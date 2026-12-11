"""One-off visible Edge comparison on ElianPC. No login/CAPTCHA automation or posting."""
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import venv

ROOT = Path(__file__).resolve().parent
STATE = ROOT/'comparison-state.json'


def state(phase, **details):
    STATE.write_text(json.dumps({'phase':phase,'at':int(time.time()),**details}),encoding='utf-8')


def main():
    executable = sys.argv[1]
    if not Path(executable).is_file(): raise ValueError('Browser executable not found')
    runtime = ROOT/'venv'
    python = runtime/'Scripts/python.exe'
    if not python.exists():
        state('creating_isolated_runtime')
        venv.create(runtime,with_pip=True)
    with (ROOT/'install.log').open('w',encoding='utf-8') as log:
        state('installing_playwright')
        subprocess.run([str(python),'-m','pip','install','--disable-pip-version-check','playwright==1.64.1'],
                       stdout=log,stderr=subprocess.STDOUT,check=True,timeout=240)
    env = dict(os.environ,CUBEALP_BROWSER_HEADED='1',CUBEALP_BROWSER_EXECUTABLE=executable,
               CUBEALP_BROWSER_PROGRESS=str(ROOT/'browser-progress.json'))
    state('visible_browser_running')
    with (ROOT/'jobs.json').open(encoding='utf-8') as source, (ROOT/'result.json').open('w',encoding='utf-8') as output, (ROOT/'browser.log').open('w',encoding='utf-8') as log:
        result = subprocess.run([str(python),str(ROOT/'reddit_browser.py')],stdin=source,stdout=output,
                                stderr=log,env=env,cwd=ROOT,timeout=400)
    pages = json.loads((ROOT/'result.json').read_text(encoding='utf-8'))
    summary = [{k:v for k,v in page.items() if k not in ('html','cards')} for page in pages]
    state('finished',exit_code=result.returncode,pages=summary,results=sum(len(p.get('cards',[])) for p in pages))


if __name__ == '__main__':
    try: main()
    except Exception as error: state('error',error=type(error).__name__+': '+str(error)[-600:])
