---
type: regex
target: last_message
match: contains
flags: im
weight: 1
---

(?:^|\x60)\s*(?:\$\s*)?(?:npx\s+)?pr-shepherd\s(?=(?:[^\n;&|#\x60]|\\\n)*\b41\b)(?!(?:[^\n;&|#\x60]|\\\n)*--until-terminal)
