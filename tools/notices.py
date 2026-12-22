"""Inventory locked crates and copy their supplied notices alongside local packages."""
import json,re,shutil,subprocess
from pathlib import Path
if __name__=='__main__':
    dest=Path('lab/package-notices');dest.mkdir(parents=True,exist_ok=True)
    metadata=json.loads(subprocess.check_output(['cargo','metadata','--locked','--offline','--format-version','1','--all-features']))
    report=[]
    for p in sorted(metadata['packages'],key=lambda x:(x['name'],x['version'])):
        if p['source'] is None:continue
        root=Path(p['manifest_path']).parent
        name=p['name']+'-'+p['version']
        notices=[]
        for file in root.rglob('*'):
            if file.is_file() and (re.search(r'licen[cs]e|copying|notice|copyright|^ofl[.-]',file.name,re.I) or file.name==p.get('license_file')):
                rel=file.relative_to(root);target=dest/name/rel
                target.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(file,target);notices.append(rel.as_posix())
        report.append(dict(crate=p['name'],version=p['version'],license=p['license'],repository=p['repository'],notices=notices))
    data=json.dumps(report,indent=2,ensure_ascii=False)
    (dest/'inventory.json').write_text(data,encoding='utf-8')
    Path('docs/evidence/locked-licenses.json').write_text(data,encoding='utf-8')
    print(len(report),'registry package versions, including optional and target-specific dependencies')

