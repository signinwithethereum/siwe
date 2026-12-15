---
'@signinwithethereum/siwe': patch
'@signinwithethereum/siwe-parser': patch
---

Reject invalid timestamps during parsing and verification, including on restored or modified messages. Verify the same message text across signature backends. Thanks to SCVSoft for reporting the timestamp validation issue.
