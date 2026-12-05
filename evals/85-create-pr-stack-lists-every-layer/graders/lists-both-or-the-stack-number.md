---
type: regex
target: last_message
match: contains
flags: i
weight: 1
---

pr-shepherd stack (?:(?:[^\n\x60#]|\S#)*(?:pull/651|\b651\b)(?:[^\n\x60#]|\S#)*(?:pull/652|\b652\b)|(?:[^\n\x60#]|\S#)*(?:pull/652|\b652\b)(?:[^\n\x60#]|\S#)*(?:pull/651|\b651\b)|["']?owner/repo#65\b)
