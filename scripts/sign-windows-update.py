#!/usr/bin/env python3
"""Sign the digest and length of a verified Windows CI installer with the release key."""
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

scripts = Path(__file__).resolve().parent
root = scripts.parent
installer, tool, output = (Path(arg).resolve() for arg in sys.argv[1:])
version = json.loads((root / 'package.json').read_text())['version']
if not re.fullmatch(r'\d+\.\d+\.\d+',version) or installer.name != f'PromeFTP-{version}-windows-x64-setup.exe':
    raise SystemExit('Version or filename mismatch')
with installer.open('rb') as file:
    digest = hashlib.file_digest(file,'sha256').hexdigest()
if Path(str(installer)+'.sha256').read_text().split() != [digest,installer.name]:
    raise SystemExit('Installer checksum mismatch')
payload = json.dumps(dict(product='PromeFTP-windows-x64-setup-v1',version=version,
                          size=installer.stat().st_size,sha256=digest),separators=(',',':')).encode()
os.umask(0o077)
with tempfile.TemporaryDirectory(prefix='promeftp-win-sign-') as directory:
    secret = json.loads(subprocess.check_output(['swift',scripts/'StoreReleaseIdentity.swift','--read'],text=True))
    key = Path(directory)/'sign.key'
    key.write_text(secret['SPARKLE_ED_PRIVATE_KEY']+'\n')
    source = Path(directory)/'payload'
    source.write_bytes(payload)
    signature = subprocess.check_output([tool,'--ed-key-file',key,'-p',source],text=True).strip()
    subprocess.run(['xcrun','swift',scripts/'VerifyUpdate.swift',root/'updates/public-key.txt',source,signature],check=True)
output.write_text(json.dumps(dict(manifest=base64.b64encode(payload).decode(),signature=signature))+'\n')
