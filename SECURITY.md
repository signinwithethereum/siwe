# Security policy

This policy covers the TypeScript packages `@signinwithethereum/siwe` and
`@signinwithethereum/siwe-parser`.

## Report a vulnerability

[Report a vulnerability privately on GitHub](https://github.com/signinwithethereum/siwe/security/advisories/new).
Please keep vulnerability details out of public issues, discussions, and pull
requests.

If you can't use GitHub, email [contact@siwe.xyz](mailto:contact@siwe.xyz)
with the subject `[Security] siwe`. Include a brief summary and ask for a
private channel before sending sensitive details.

## What to include in a private report

- The package version or commit, runtime, and relevant configuration.
- What you expected, what happened, and how it could affect users.
- Steps to reproduce the problem, ideally with a minimal test using synthetic
  data. For verification issues, include the exact test message and signature
  if you can share them safely.

Never include private keys, seed phrases, live session tokens, or user data.

Reports about older versions are welcome. If you've tested the latest stable
release, include the result. If several SIWE libraries are affected, list them
in one report.

## Coordinated disclosure

Maintainers will review the report privately and may ask for more information.
Please coordinate publication with the maintainers so affected users have time
to update or apply a mitigation.
