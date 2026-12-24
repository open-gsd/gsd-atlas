# Deferred items

- **Plan 05-63:** a file of `it.skipIf(x)` followed by 100000 `.a()` calls (400 KB) was not judged within 280 s, at b01d9d33 and after this plan alike. At 100 KB it takes 0.55 s. The cause was not profiled.
