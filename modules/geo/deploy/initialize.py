"""Initialize dedicated server secrets without printing credentials."""
import os
from pathlib import Path
import secrets

root = Path('/opt/geo-aeo-tracker')
path = root / '.env'
if not path.exists():
    values = {
        'MONITOR_JWT_SECRET': secrets.token_hex(32),
        'MONITOR_ADMIN_TOKEN': secrets.token_hex(32),
        'GEO_MONITOR_ACCESS_TOKEN': secrets.token_urlsafe(24),
    }
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, 'w') as stream:
        stream.write(''.join(f'{key}={value}\n' for key, value in values.items()))
print('Dedicated deployment configuration ready')
