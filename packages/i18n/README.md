# @sar/i18n

Translation resources shared by the C2 and the mobile app (ADR-0017). Languages today: `en`, `he`.

```
locales/<language>/meta.json   { "name": "English", "dir": "ltr" }
locales/<language>/<ns>.json   one file per namespace (common, app-shell, codes, field-ui, field-codes, ...)
```

`npm run generate -w @sar/i18n` builds `src/generated/resources.ts`, which lists the languages and their resources. **Adding a language is adding a folder under `locales/`**: no code changes. The drift check fails CI when the generated file is stale.

## Checks (`npm run lint`)

- All languages have the same namespaces and keys; every key used in source as `t('namespace:key')` exists and every defined key is used (namespaces `codes` and `field-codes` are dynamic: their keys are backend codes that the client looks up by value).
- Every code that the contracts can send has a translation in every language: `codes:<property>.<value>` (for example `codes:commStatus.no-comms`, `codes:reasonCode.stream.gap-detected`), found from `contracts/schemas` and the valid `contracts/examples`.
- A new dummy language is accepted without code changes (test).

## API

`languages`, `resources`, `namespaces`, `detectLanguage({ stored, preferred })` (a stored choice wins, then the device language, then English), `directionOf(code)`.
