"""Small, deterministic reranker over already authorized, current source candidates.

Older deployed search RPCs return ordered candidates without cosine scores. Never
interpret positive similarity as proof of relevance: combine lexical evidence and
opt-in high-confidence semantic metadata on an explicit normalized scale.
"""
import re
from math import isfinite

STOP = frozenset("""
a an and are as at be by can could do does for from give have how i in is it
me my of on or our please provide should show tell that the their them then
this to us using was were what when where which who will with would you your
answer search look knowledge documents files memory memories saved information
""".split())

# Small general language normalization, not account values or source titles.
ALIASES = {
    'preferred':'prefer', 'preferences':'prefer', 'preference':'prefer', 'prefers':'prefer',
    'practical':'practice', 'practicing':'practice', 'practise':'practice',
    'exercises':'exercise','exercising':'exercise','challenge':'exercise','challenges':'exercise','hands-on':'practice',
    'coding':'code','programming':'code','programs':'code',
    'studying':'study','studies':'study', 'studied':'study',
    'schedule':'time','timing':'time','scheduled':'time','times':'time',
    'evenings':'evening', 'night':'evening', 'nightly':'evening',
    'brief':'concise','short':'concise','succinct':'concise',
    'instructions':'instruction','explanations':'explain','explanation':'explain',
    'editor':'ide','editors':'ide','vscode':'ide',
}
GENERIC = frozenset(('prefer','time','instruction','explain','practice','exercise','code','ide','concise'))


def terms(text):
    result=set()
    for word in re.findall(r'[\w]+(?:-[\w]+)*',str(text).casefold()):
        if word in STOP or len(word)<2:continue
        word=ALIASES.get(word,word)
        if word.endswith('s') and len(word)>4 and not word.endswith('ss'):
            word=word[:-1]
        result.add(word)
    return result


def relevance(query, text, title=''):
    wanted=terms(query)
    if not wanted:return 0.0
    body=terms(text)
    named=terms(title)
    overlap=wanted & (body|named)
    # Generic concepts alone should not outrank domain-specific evidence.
    weight=lambda w: .35 if w in GENERIC else 1.0
    matched=sum(weight(w) for w in overlap)
    if not overlap or not (overlap-GENERIC) and len(overlap)<2:return 0.0
    total=sum(weight(w) for w in wanted)
    return matched/total + .12*sum(weight(w) for w in overlap&named)/total


def rank_passages(query, candidates, limit=5):
    ranked=[];seen=set()
    for position, row in enumerate(candidates):
        if not isinstance(row,dict) or not isinstance(row.get('name'),str) or not isinstance(row.get('content'),str):continue
        key=(row['name'],row.get('revision'),row.get('line_start'),row.get('line_end'),row['content'])
        if key in seen:continue
        seen.add(key)
        lexical=relevance(query,row['content'],row['name'])
        semantic=row.get('score') if row.get('mode')=='semantic' else None
        semantic=semantic if type(semantic) in (int,float) and isfinite(semantic) and -1<=semantic<=1 else None
        # Cosine scores and SQL keyword rank are not comparable; normalize only
        # strong semantic evidence onto our lexical scale. Ignore raw keyword scores.
        semantic_strength=max(0.0,(semantic-.70)/.30) if semantic is not None else 0.0
        if lexical<.18 and (semantic is None or semantic<.82):continue
        score=max(lexical,semantic_strength*.85)+min(lexical,semantic_strength)*.10
        ranked.append((-score,position,row))
    ordered=sorted(ranked,key=lambda x:(x[0],x[1]))
    if not ordered:return []
    floor=max(.18,-ordered[0][0]*.48)
    return [row for negative,_,row in ordered if -negative>=floor][:limit]


def keyword_query(query):
    # PostgreSQL websearch_to_tsquery accepts a bounded OR expression. Keep the
    # original terms for lexical DB matching, not stemming aliases.
    words=[]
    for word in re.findall(r'[\w]+(?:-[\w]+)*',query.casefold()):
        if word not in STOP and len(word)>1 and word not in words:words.append(word)
    return ' OR '.join('"'+w+'"' for w in words[:10]) or query
