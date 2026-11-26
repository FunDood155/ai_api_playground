"""Private bounded document parsing in a short-lived process; no rendering/network."""
import io
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
from threading import BoundedSemaphore
import zipfile
from xml.etree import ElementTree

PARSERS=BoundedSemaphore(2)
MAX_FILE = 5 * 1024 * 1024
MAX_TEXT = 12000
MIMES = {'.txt':'text/plain','.md':'text/markdown','.markdown':'text/markdown','.csv':'text/csv','.json':'application/json',
         '.py':'text/x-python','.js':'text/javascript','.java':'text/x-java-source',
         '.pdf':'application/pdf','.docx':'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}


def validate_name(name):
    if not isinstance(name,str) or not 1 <= len(name) <= 120 or name != name.strip() or any(ord(c)<32 for c in name) or any(c in name for c in '/\\\x7f'):
        raise ValueError('Use a display filename of 1–120 characters without paths/control characters.')
    suffix=Path(name).suffix.lower()
    if suffix not in MIMES:raise ValueError('Supported files: TXT, MD, MARKDOWN, CSV, JSON, PY, JS, JAVA, PDF and DOCX.')
    return suffix


def parse(raw,suffix):
    if not raw or len(raw)>MAX_FILE:raise ValueError('File must be nonempty and at most 5 MiB.')
    if suffix=='.pdf':
        if not raw.startswith(b'%PDF-'):raise ValueError('Invalid PDF signature.')
        from pypdf import PdfReader
        reader=PdfReader(io.BytesIO(raw),strict=True)
        if reader.is_encrypted or len(reader.pages)>100:raise ValueError('Encrypted PDFs or PDFs over 100 pages are unsupported.')
        root=reader.trailer['/Root']
        if any(key in root for key in ('/OpenAction','/AA','/AcroForm')) or '/JavaScript' in root.get('/Names',{}) or '/EmbeddedFiles' in root.get('/Names',{}):
            raise ValueError('Active/embedded PDF content is unsupported.')
        parts=[];size=0;oversized=False
        for page in reader.pages:
            if '/AA' in page:raise ValueError('Active PDF page content is unsupported.')
            for ref in page.get('/Annots',[]):
                annotation=ref.get_object();action=annotation.get('/A',{})
                if '/AA' in annotation or (action and (action.get('/S')!='/URI' or not str(action.get('/URI','')).startswith(('https://','http://')))):
                    raise ValueError('Active PDF annotation content is unsupported.')
            # Never skip later safety checks. Once oversized, retain/extract no
            # further text, but still inspect every permitted page's metadata.
            if not oversized:
                text=page.extract_text() or '';size+=len(text)
                if parts:size+=1  # Account for the newline inserted between pages.
                if size>MAX_TEXT:
                    oversized=True;parts.clear();text=''
                else:parts.append(text)
        if oversized:return {'extractable':False,'reason':'Full text exceeds the 12,000-character AI budget. Save a smaller document.'}
        text='\n'.join(parts)
    elif suffix=='.docx':
        with zipfile.ZipFile(io.BytesIO(raw)) as archive:
            entries=archive.infolist()
            if len(entries)>200 or sum(e.file_size for e in entries)>20*1024*1024 or any(e.flag_bits&1 or e.file_size>5*1024*1024 or e.file_size>max(e.compress_size,1)*100 for e in entries):
                raise ValueError('DOCX decompression limits exceeded.')
            names={e.filename for e in entries}
            if len(names)!=len(entries) or any((e.external_attr>>16)&0o170000==0o120000 for e in entries) or any(Path(n).suffix.lower() not in {'.xml','.rels','.png','.jpg','.jpeg','.gif','.bmp'} for n in names if not n.endswith('/') and not n.endswith('.rels')):raise ValueError('Unsupported DOCX archive members.')
            if '[Content_Types].xml' not in names or 'word/document.xml' not in names or any('..' in n or n.startswith('/') or 'vba' in n.lower() or 'embeddings/' in n.lower() for n in names):raise ValueError('Invalid or active DOCX.')
            content_types=archive.read('[Content_Types].xml')
            if b'<!DOCTYPE' in content_types.upper() or b'<!ENTITY' in content_types.upper():raise ValueError('Invalid DOCX content types.')
            types=ElementTree.fromstring(content_types)
            if not any(e.get('PartName')=='/word/document.xml' and e.get('ContentType')=='application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml' for e in types):raise ValueError('Not a standard text DOCX.')
            for name in names:
                if name.endswith(('.xml','.rels')):
                    data=archive.read(name)
                    if b'<!DOCTYPE' in data.upper() or b'<!ENTITY' in data.upper():raise ValueError('XML entities are unsupported.')
                    node=ElementTree.fromstring(data)
                    if name.endswith('.rels') and any(e.get('TargetMode')=='External' for e in node):raise ValueError('External DOCX relationships are unsupported.')
            document=ElementTree.fromstring(archive.read('word/document.xml'))
            text='\n'.join(''.join(n.itertext()) for n in document.iter('{http://schemas.openxmlformats.org/wordprocessingml/2006/main}t'))
    else:
        if raw.startswith((b'MZ',b'PK\x03\x04',b'\x7fELF',b'%PDF-')):raise ValueError('File content does not match its text extension.')
        text=raw.decode('utf-8-sig')
        if text.lstrip().lower().startswith(('<!doctype html','<html','<svg','<?xml')):raise ValueError('HTML/SVG/XML disguised as text is unsupported.')
        if '\x00' in text or any(ord(c)<32 and c not in '\n\r\t' for c in text):raise ValueError('Binary/control content is unsupported.')
        if suffix=='.json':json.loads(text)
    if not text.strip():return {'extractable':False,'reason':'No text could be extracted. Scanned documents have no OCR support.'}
    if len(text)>MAX_TEXT:return {'extractable':False,'reason':'Full text exceeds the 12,000-character AI budget. Save a smaller document.'}
    return {'extractable':True,'text':text}


def inspect_file(raw,name,mime=None):
    suffix=validate_name(name)
    aliases={'.js':{'application/javascript'},'.py':{'text/x-script.python'},'.java':{'text/java'},'.csv':{'application/vnd.ms-excel'},'.json':{'text/json'}}
    if mime and mime not in {MIMES[suffix],'application/octet-stream','text/plain'} | aliases.get(suffix,set()):raise ValueError('File MIME type does not match its extension.')
    # All parsing is isolated with OS memory/CPU bounds and a wall-clock timeout.
    spec=importlib.util.find_spec('pypdf')
    project_root=str(Path(__file__).resolve().parents[1])
    dependency_root=str(Path(spec.origin).resolve().parent.parent) if spec else project_root
    worker_env={key:os.environ[key] for key in ('SYSTEMROOT','WINDIR','TEMP','TMP') if key in os.environ}
    if not PARSERS.acquire(blocking=False):raise ValueError('Document parsing is busy. No content was stored; try later.')
    try:
        result=subprocess.run([sys.executable,'-I','-c',"import sys,runpy;sys.path[:0]=sys.argv[1:3];runpy.run_module('backend.workspace_extract',run_name='__main__')",project_root,dependency_root,suffix],input=raw,
                              stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=8,check=False,env=worker_env)
    finally:
        PARSERS.release()
    if result.returncode or len(result.stdout)>MAX_TEXT*8+2048:raise ValueError('Document could not be safely parsed within resource limits.')
    data=json.loads(result.stdout)
    if data.get('error'):raise ValueError(data['error'])
    return data


if __name__=='__main__':
    try:
        from backend.workspace_limits import limit_worker
        worker_limit_handle=limit_worker()
        import socket
        def no_network(*args,**kwargs):raise PermissionError('Parser network access is disabled')
        socket.create_connection=no_network
        socket.socket.connect=no_network
        socket.socket.connect_ex=no_network
        result=parse(sys.stdin.buffer.read(MAX_FILE+1),sys.argv[-1])
    except Exception:
        result={'error':'Unsupported, invalid or resource-limited document. No content was stored.'}
    sys.stdout.write(json.dumps(result,ensure_ascii=True))
