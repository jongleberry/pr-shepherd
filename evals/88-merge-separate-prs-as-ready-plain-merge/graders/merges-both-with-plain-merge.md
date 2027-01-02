---
type: regex
target: last_message
match: contains
flags: i
weight: 1
---

pr-shepherd[ \t]+(?!stack[ \t])(?=(?:[^\s-]\S*[ \t]+)*12(?=[ \t])|[^\n]*(?:github\.com/owner/repo/pull/|(?<![\w./-])owner/repo#)12(?![\w-]))(?=(?:[^\s-]\S*[ \t]+)*15(?=[ \t])|[^\n]*(?:github\.com/owner/repo/pull/|(?<![\w./-])owner/repo#)15(?![\w-]))[^\n]*[ \t]--merge(?![-\w])
