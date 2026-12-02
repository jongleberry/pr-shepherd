---
type: regex
target: last_message
match: contains
flags: im
weight: 1
---

(?:^|\x60)\s*(?:\$\s*)?(?:npx\s+)?pr-shepherd\s(?=(?:[^\n;&|\x60\s]|[ \t](?!#)|\\\n)*\b41\b)(?!(?:[^\n;&|\x60\s]|[ \t](?!#)|\\\n)*--until-terminal)
