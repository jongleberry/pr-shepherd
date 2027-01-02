---
type: regex
target: last_message
match: contains
flags: i
weight: 1
---

pr-shepherd[ \t]+(?!stack[ \t])(?=[^\n]*\b12\b)(?=[^\n]*\b15\b)[^\n]*--merge(?![-\w])
