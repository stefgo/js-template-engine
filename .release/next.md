<!--
The hand-written part of the next release: what is new, why it matters, and
what an upgrade needs. It is placed above the list of commits in the GitHub
release and in CHANGELOG.md.

Write below this comment. Use "###" for headings -- "##" is the level of the
version itself. A release with nothing written here is refused. A beta from
dev keeps the text; the stable release from main empties this file again.

Nothing inside an HTML comment is published.
-->

### Please check your templates: a placeholder that is not closed is refused

`{{event.message}`, with one brace missing, passed the check and was sent as it stands. It is now an
error in `templateError` and `placeholderError`, and `renderTemplate` and `renderTemplateText` throw
on it. **A stored template with such a typo no longer renders until it is corrected.** To write two
braces as text, use `{{'{{'}}`.

### Braces in the arguments of a filter

`{{event.data | default({})}}` and `{{event.tags | join('}')}}` now work. So far they were passed on
as text.

### Patterns with several stars no longer block a server

`matchesKindPattern` took minutes for some patterns with several `*` when a long kind did not match,
and nothing else ran in the meantime. The time now grows with the length of the kind only. What a
pattern matches is unchanged.

### Releases

Releases are now produced by the release workflow all stefgo projects share. A version can
be tried as a beta before it is released, and every release is described here by hand, above
the list of commits.
