---
type: regex
target: last_message
match: contains
flags: i
weight: 1
---

pr-shepherd(?:[^\S\n]|\\\n)+https://github\.com/owner/repo/pull/43(?![\w/])(?!(?:[^\n;&|\x60]|\\\n)*?(?:https?://|#\d))
