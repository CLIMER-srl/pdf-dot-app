"""Dry-run by default; --apply targets an already confirmed GitHub repository."""
import argparse, json, re, subprocess, tempfile
from pathlib import Path
src=Path(__file__).resolve().parents[1]/'docs'/'ISSUES.md'
def gh(*args):
    return subprocess.check_output(['gh',*args],text=True,encoding='utf-8').strip()
def rows():
    chunks=re.split(r'^## (PDF-\d+) · (.+)$',src.read_text(encoding='utf-8'),flags=re.M)
    seen=set()
    for i in range(1,len(chunks),3):
        key,title,body=chunks[i:i+3]
        deps=set(re.findall(r'PDF-\d+',body.split('**Acceptance**')[0]))
        if key in seen or not deps<=seen or not all(s in body for s in ('**Acceptance**','**Test**')):
            raise ValueError(f'Invalid issue or out-of-order dependency: {key}')
        seen.add(key);yield key,title,body.strip()
def main():
    parser=argparse.ArgumentParser();parser.add_argument('--repo');parser.add_argument('--apply',action='store_true');a=parser.parse_args()
    issues=list(rows())
    if not issues: raise ValueError('The importable backlog contains no issues')
    if not a.apply:
        for key,title,_ in issues: print(key,title)
        return
    if not a.repo or not re.fullmatch(r'[\w.-]+/[\w.-]+',a.repo):parser.error('Provide confirmed --repo OWNER/REPO')
    # Paginate all states to avoid recreating closed items on subsequent imports.
    pages=json.loads(gh('api','--paginate','--slurp',f'repos/{a.repo}/issues?state=all&per_page=100'))
    known={}
    for page in pages:
        for issue in page:
            match=re.match(r'^\[(PDF-\d+)\]',issue['title'])
            if match and 'pull_request' not in issue:known[match[1]]=issue['html_url']
    for key,title,body in issues:
        if key in known:continue
        for dep,url in known.items(): body=body.replace(dep,f'[{dep}]({url})')
        with tempfile.TemporaryDirectory() as d:
            f=Path(d)/'body.md';f.write_text(body,encoding='utf-8')
            known[key]=gh('issue','create','--repo',a.repo,'--title',f'[{key}] {title}','--body-file',str(f))
        print(known[key])
if __name__=='__main__':main()

