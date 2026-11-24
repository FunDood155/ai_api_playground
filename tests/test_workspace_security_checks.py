"""Offline PDF regressions and synthetic evaluation of the migration policy predicate.

SQLite evaluates the actual extracted WHERE clause using catalog/function shims.
This does NOT execute the migration or prove PostgreSQL deparsing/permissions.
"""
import io
import json
from pathlib import Path
import sqlite3
from unittest import TestCase
from unittest.mock import patch

from pypdf import PdfReader, PdfWriter
from pypdf._page import PageObject
from pypdf.generic import ArrayObject, DictionaryObject, NameObject, TextStringObject
from reportlab.pdfgen import canvas
from backend.workspace_extract import inspect_file, parse, MAX_TEXT


def pdf_document(first='Ordinary text', unsafe=None):
    raw=io.BytesIO();doc=canvas.Canvas(raw,invariant=1)
    doc.drawString(20,700,first);doc.showPage()
    doc.drawString(20,700,'Later safe page');doc.save()
    writer=PdfWriter();writer.append(PdfReader(io.BytesIO(raw.getvalue())))
    action=DictionaryObject({NameObject('/S'):NameObject('/JavaScript'),NameObject('/JS'):TextStringObject('never executed')})
    if unsafe=='page':writer.pages[1][NameObject('/AA')]=DictionaryObject({NameObject('/O'):action})
    if unsafe=='annotation':writer.pages[1][NameObject('/Annots')]=ArrayObject([DictionaryObject({NameObject('/Subtype'):NameObject('/Link'),NameObject('/A'):action})])
    output=io.BytesIO();writer.write(output);return output.getvalue()


class PdfSafetyTests(TestCase):
    def test_valid_and_benign_oversized_pdfs_preserve_behavior(self):
        raw=pdf_document()
        self.assertIn('Later safe page',parse(raw,'.pdf')['text'])
        self.assertTrue(inspect_file(raw,'ordinary.pdf')['extractable'])
        large=pdf_document('X'*(MAX_TEXT+1))
        for result in (parse(large,'.pdf'),inspect_file(large,'large.pdf')):
            self.assertFalse(result['extractable']);self.assertIn('12,000',result['reason']);self.assertNotIn('text',result)

    def test_oversized_pdf_still_rejects_later_page_actions_and_annotations(self):
        for unsafe in ('page','annotation'):
            with self.subTest(unsafe=unsafe):
                raw=pdf_document('X'*(MAX_TEXT+1),unsafe)
                with self.assertRaises(ValueError):parse(raw,'.pdf')
                with self.assertRaises(ValueError):inspect_file(raw,'unsafe.pdf')

    def test_no_later_text_extraction_after_limit_but_metadata_is_checked(self):
        original=PageObject.extract_text;calls=[]
        def tracked(page,*args,**kwargs):
            calls.append(page);return original(page,*args,**kwargs)
        with patch.object(PageObject,'extract_text',tracked):
            self.assertFalse(parse(pdf_document('X'*(MAX_TEXT+1)),'.pdf')['extractable'])
        self.assertEqual(len(calls),1)
        # Inter-page separators count toward the same budget.
        with patch.object(PageObject,'extract_text',side_effect=['X'*MAX_TEXT,'Y']):
            self.assertFalse(parse(pdf_document(),'.pdf')['extractable'])


class StoragePolicyContractTests(TestCase):
    @classmethod
    def setUpClass(cls):
        migration=Path(__file__).resolve().parents[1]/'database/20261115165135_memory_projects.sql'
        sql=migration.read_text(encoding='utf-8')
        clause='SELECT 1 FROM pg_catalog.pg_policy p'+sql.split('SELECT 1 FROM pg_catalog.pg_policy p',1)[1].split('\n )\n AND',1)[0]
        # Only catalog naming, regclass resolution and ANY-array membership are
        # shimmed. Every security condition comes directly from the migration.
        clause=clause.replace('pg_catalog.','').replace("'storage.objects'::regclass","'storage.objects'")
        for role in ('anon','authenticated'):
            expression=f"(SELECT oid FROM pg_roles WHERE rolname='{role}')=ANY(p.polroles)"
            assert expression in clause
            clause=clause.replace(expression,f"has_role(p.polroles,(SELECT oid FROM pg_roles WHERE rolname='{role}'))")
        cls.query='SELECT EXISTS('+clause+')'

    def evaluate(self,**changes):
        db=sqlite3.connect(':memory:')
        db.create_function('cardinality',1,lambda v:len(json.loads(v)))
        db.create_function('has_role',2,lambda v,r:int(r in json.loads(v)))
        db.create_function('pg_get_expr',3,lambda expression,relation,pretty:expression)
        db.executescript('CREATE TABLE pg_policy(polrelid,polname,polpermissive,polcmd,polroles,polqual,polwithcheck); CREATE TABLE pg_class(oid,relrowsecurity); CREATE TABLE pg_roles(oid,rolname);')
        predicate="(bucket_id <> 'tarvx-workspaces'::text)"
        values=dict(polrelid='storage.objects',polname='tarvx_workspace_browser_denial',polpermissive=False,polcmd='*',polroles=[11,22],polqual=predicate,polwithcheck=predicate)
        rls=changes.pop('rls',True);missing=changes.pop('missing',False);values.update(changes)
        values['polroles']=json.dumps(values['polroles'])
        db.execute('INSERT INTO pg_class VALUES (?,?)',('storage.objects',rls))
        db.executemany('INSERT INTO pg_roles VALUES (?,?)',[(11,'anon'),(22,'authenticated')])
        if not missing:db.execute('INSERT INTO pg_policy VALUES (?,?,?,?,?,?,?)',tuple(values.values()))
        try:return bool(db.execute(self.query).fetchone()[0])
        finally:db.close()

    def test_expected_policy_passes_independently_of_role_order(self):
        self.assertTrue(self.evaluate());self.assertTrue(self.evaluate(polroles=[22,11]))

    def test_missing_or_weakened_same_name_policy_is_rejected(self):
        mutations=[dict(missing=True),dict(polpermissive=True),dict(polcmd='r'),dict(polcmd='a'),dict(polcmd='w'),dict(polcmd='d'),dict(polroles=[11]),dict(polroles=[22]),dict(polroles=[0]),dict(polroles=[11,22,33]),dict(polroles=[11,33]),dict(polroles=[11,11]),dict(polqual='true'),dict(polwithcheck='true'),dict(polqual=None),dict(polwithcheck=None),dict(polrelid='public.other'),dict(rls=False),dict(polname='other')]
        for change in mutations:
            with self.subTest(change=change):self.assertFalse(self.evaluate(**change))
        # Even equivalent/unexpected deparsing requires human review, never a
        # permissive fallback to policy-name-only verification.
        self.assertFalse(self.evaluate(polqual="('tarvx-workspaces'::text <> bucket_id)"))
