---
type: regex
target: last_message
match: contains
flags: i
weight: 1
---

pr-shepherd\b(?=(?:[^\n;&|\x60]|\\\n)*--merge(?![-\w]))
