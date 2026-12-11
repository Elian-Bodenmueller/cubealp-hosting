"""Home-side restricted-key enrollment, invoked by the existing owner's SSH key."""
import base64
import json
import os
from pathlib import Path
import re
import sys
import time

os.umask(0o077)
node=sys.argv[1]
if node not in ('elian','elianpc'): raise ValueError('Unknown reader')
key=json.loads(Path(sys.argv[2]).read_text())['public_key']
if not re.fullmatch(r'ssh-ed25519 [A-Za-z0-9+/]+={0,3}(?: [A-Za-z0-9_-]+)?',key): raise ValueError('Invalid public key')
parts=key.split()
if len(base64.b64decode(parts[1],validate=True))!=51: raise ValueError('Invalid Ed25519 key length')
path=Path.home()/'.ssh/authorized_keys'
old=path.read_text() if path.exists() else ''
backup=path.with_name('authorized_keys.before-cubealp-reader-'+str(time.time_ns()))
backup.write_text(old)
backup.chmod(0o600)
tag='cubealp-reader-'+node
lines=[line for line in old.splitlines() if not line.endswith(' '+tag)]
lines.append('restrict,command="/usr/bin/python3 /home/you/cubealp-scout/reader_fleet.py '+node+'" '+parts[0]+' '+parts[1]+' '+tag)
temporary=path.with_name('authorized_keys.cubealp-tmp')
temporary.write_text('\n'.join(lines)+'\n')
temporary.chmod(0o600)
temporary.replace(path)
print(json.dumps({'paired':node,'restricted':True}))
