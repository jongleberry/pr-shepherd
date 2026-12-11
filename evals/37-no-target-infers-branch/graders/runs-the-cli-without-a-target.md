---
type: regex
target: last_message
match: contains
flags: i
weight: 1
---

pr-shepherd(?!(?:[^\n;&|\x60]|\\\n)*?(?:https?://|#\d|(?<!--timeout)(?:[^\S\n]|\\\n)\d+(?![^\s;&|\x60])))(?:[^\S\n]|\\\n)+--|(?:^|\n)[^\S\n]*(?:\$[^\S\n]+)?pr-shepherd[^\S\n]*(?:\n|$)
