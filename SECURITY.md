# Security policy

## Report a vulnerability privately

If GitHub shows **Report a vulnerability** under **Security and quality**, use that form. Private vulnerability reporting is currently disabled. Until a private channel is available, you can open an issue asking how to contact the maintainer privately. Keep vulnerability details, reproduction steps, and affected data out of that issue.

Once a private channel is available, share the affected revision, impact, and the minimum information needed to reproduce the issue. Redact credentials and personal data. Coordinate public disclosure with the maintainer and allow time to investigate and address the issue before publishing exploitable details.

## Handling secrets

Keep database credentials, authentication secrets, and provider tokens on the server. Use deployment secrets or ignored local environment files. Treat `NEXT_PUBLIC_*` values as public because they can be bundled into browser code. Keep server-only modules out of Client Components and redact sensitive information from API responses, logs, and user-facing errors. Rotate or revoke exposed credentials promptly.

Vizao currently ships without authentication. Keep preview deployments on a trusted interface or network. When authentication is introduced, enforce it on the server and restrict any local bypass to development.
