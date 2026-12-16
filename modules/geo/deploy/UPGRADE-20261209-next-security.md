# Next.js security upgrade

Release: `20261209-next-security`

- Upgraded Next.js from 16.4.2 to 16.5.1 using the security policy.
- Applied compatible npm advisory fixes; `npm audit` reports zero vulnerabilities.
- This release is based on the deployed `20261208-get-platforms` source and only replaces the Web container.
- Monitor, browser, volumes, and SQLite data remain unchanged.
- Rollback: `/opt/geo-aeo-tracker/backups/20261209-next-security/rollback.sh`.
