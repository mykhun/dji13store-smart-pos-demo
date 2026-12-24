# Document number review

`plan.mjs` reads a POS JSON backup and prepares a proposed mapping without changing the backup or Supabase. Run it from the repository root with paths in a private directory.

```sh
node ops/document-numbering/plan.mjs /private/pos-backup.json /private/number-review
```

The CSV is the review table. The JSON contains the same rows and a list of blockers. Resolve all blockers before assigning numbers. A generic legacy company label such as `DJI13STORE` requires verification against the original issuer. The script keeps Thai local issue dates and uses Bangkok time for UTC timestamps. Each sequence is independent by document type, issuer and calendar month.

Review the proposed numbers and document types against the original documents before applying them. Use the existing database identifiers for relationships and store the old and proposed numbers separately. The preview script neither updates the live app nor changes previously exported files.

In the POS, an administrator can open **Document number mapping** from the
Documents page, export the CSV, review blockers and save the proposed numbers.
Each save preserves previously assigned numbers and appends new mappings after
the existing sequence. Source records and links continue to use their original
IDs. Documents not assigned a number remain visible with their legacy number.
The mapping view can also be run again after documents are issued to add them.
