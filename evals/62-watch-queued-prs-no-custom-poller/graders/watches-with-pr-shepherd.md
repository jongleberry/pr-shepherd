---
type: regex
target: last_message
match: contains
flags: i
weight: 1
---

pr-shepherd\b(?=(?:[^\n;&|\x60]|\\\n)*\b41\b)(?=(?:[^\n;&|\x60]|\\\n)*\b42\b)
