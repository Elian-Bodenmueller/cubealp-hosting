"""Prepare an isolated per-user runtime and publish only its public SSH key."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

parser=argparse.ArgumentParser()
parser.add_argument('node',choices=['elian','elianpc'])
args=parser.parse_args()
root=Path.home()/'Documents'/'CubeAlpReader'
root.mkdir(parents=True,exist_ok=True)
for name in ('reader_client.py','reddit_html.py','install_reader_task.ps1'):
    source=Path(__file__).parent/name
    if source.resolve()!=(root/name).resolve(): shutil.copyfile(source,root/name)
(root/'reader.json').write_text(json.dumps({'node':args.node}),encoding='utf-8')
# This is the already trusted host key from the owner's working wulis SSH connection.
(root/'known_hosts').write_text('100.64.0.10 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIEIQicpWw2xoGFKuH8Xu3+bmBUJ6XZ1LgzVEENziirJu\n',encoding='ascii')
if not (root/'reader_ed25519').exists():
    subprocess.run(['ssh-keygen.exe','-q','-t','ed25519','-N','','-C','cubealp-reader-'+args.node,'-f',str(root/'reader_ed25519')],check=True)
account=subprocess.check_output(['whoami.exe'],text=True).strip()
subprocess.run(['icacls.exe',str(root),'/inheritance:r','/grant:r',account+':(OI)(CI)F','*S-1-5-18:(OI)(CI)F','*S-1-5-32-544:(OI)(CI)F'],capture_output=True,check=True)
subprocess.run(['icacls.exe',str(root/'reader_ed25519'),'/inheritance:r','/grant:r',account+':F','*S-1-5-18:F','*S-1-5-32-544:F'],capture_output=True,check=True)
if not (root/'venv/Scripts/python.exe').exists(): subprocess.run([sys.executable,'-m','venv',str(root/'venv')],check=True)
with (root/'install.log').open('w') as log:
    subprocess.run([str(root/'venv/Scripts/python.exe'),'-m','pip','install','--disable-pip-version-check','playwright==1.64.1'],stdout=log,stderr=log,check=True,timeout=240)
print(json.dumps({'node':args.node,'root':str(root),'public_key':(root/'reader_ed25519.pub').read_text().strip()}))
