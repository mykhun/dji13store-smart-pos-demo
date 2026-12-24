# Document number review

`plan.mjs` reads a POS JSON backup and prepares a proposed mapping without changing the backup or Supabase. Run it from the repository root with paths in a private directory.

```sh
node ops/document-numbering/plan.mjs /private/pos-backup.json /private/number-review
```

The CSV is the review table. The JSON contains the same rows and a list of blockers. Resolve all blockers before assigning numbers. A generic legacy company label such as `DJI13STORE` requires verification against the original issuer. The script keeps Thai local issue dates and uses Bangkok time for UTC timestamps. Each sequence is independent by document type, issuer and calendar month.

Review the proposed numbers and document types against the original documents before applying them. Use the existing database identifiers for relationships and store the old and proposed numbers separately. The preview script neither updates the live app nor changes previously exported files.

In the connected POS, the first Admin session initializes the numbering registry
from the synced workspace. Subsequent document saves add numbers automatically.
Existing mappings are preserved. Concurrent updates retry against the latest
registry before assigning additional numbers. An Admin can open **Document
number mapping** to review unresolved records and export the confirmed CSV.
Source records and relationships retain their original identifiers.
