# mC0de File Commander 1.0.0

Preview top-level file operations offline. By default nothing is written. Only copy supports --apply. Requires Node.js 18 or later. CommonJS, built-in modules only, MIT.

## Quick start

Use two separate, existing directories. From the unpacked folder run

    node mc0de-file-commander.cjs ./inbox --dest ./review
    node mc0de-file-commander.cjs ./inbox --dest ./review --operation rename --prefix draft_ --json
    node mc0de-file-commander.cjs ./inbox --dest ./review --operation move --output ./plan.json
    node mc0de-file-commander.cjs ./inbox --dest ./review --apply --output ./copies.json

Review the input directory before applying. Each invocation builds a fresh plan. A report cannot be replayed. Run npm test in the source ZIP to execute the offline suite.

## Installed CLI

    mc0de-file-commander ROOT --dest DIR [--operation copy|move|rename] [--prefix TEXT] [--apply] [--max-file BYTES] [--max-total BYTES] [--stream-timeout SECONDS] [--json] [--quiet] [--output PATH]
    mc0de-file-commander --help
    mc0de-file-commander --version

Use a space between option and value. Quote paths containing spaces. Use ./ before a relative path beginning with a dash. Copy and move retain each basename. Rename prepends the required 1–32 character prefix of ASCII letters, digits, hyphens and underscores. Move and rename are previews only. Actual moves and renames are deferred. Duplicate analysis, folder comparison and archives are outside scope.

Only direct regular files qualify. Nested directories are checked for traversal limits and links. Their files are never copied. The .git and node_modules directories are skipped. Git ignore patterns have no effect. Use disjoint trees. Links at the root or destination, devices, unsafe names, case-insensitive name conflicts and existing targets are rejected. Name checks include Windows reserved names, control characters, forbidden punctuation, trailing dots or spaces and names over 255 UTF-8 bytes.

## Limits and outcomes

| Option | Default | Inclusive integer range |
| --- | ---: | --- |
| --max-file | 4294967296 bytes (4 GiB) | 1048576–1099511627776 |
| --max-total | 10737418240 bytes (10 GiB) | 1048576–1099511627776 |
| --stream-timeout | 3600 seconds | 60–86400 |

Preflight checks sizes and opens eligible files for identity checks without reading contents. The traversal budget is 10,000 entries and 20 directory levels below ROOT. The destination name index also allows 10,000 entries. The 60-second preflight deadline is separate from copying. No content parsing occurs, so parsed-content limits do not govern payloads.

| Finding | Meaning |
| --- | --- |
| FC-001 | File exceeds the individual byte limit. Skipped. |
| FC-002 | Next eligible file would exceed the total. Planning stopped. |
| FC-003 | Link, unreadable entry or changed identity during preflight. |
| FC-004 | Entry, depth or preflight time limit reached. |

- Exit 0 means a complete preview or successful copy.
- Exit 1 means invalid input, unsafe operation, collision, copy or report failure. Check the destination before retrying.
- Exit 2 means incomplete preflight. No copies are started. An explicit report can still be written.

Copying streams at most 1 MiB per chunk. A single monotonic deadline covers every copy from the first destination open through finalization. It never resets between files. Expiry cancels streaming. Pending filesystem calls may take time to return. An error stops further work. Completed copies and new partial files, including partial reports, may remain. Only fully finished copies count as completed. Originals are never removed or modified. New files preserve bytes only. File metadata is not replicated. Directories are never created. Exclusive creation protects existing files. There is no overwrite or rollback option. Identity and containment are rechecked, but hostile concurrent filesystem changes cannot all be prevented. Use trusted, stable local directories.

## Reports and privacy

--quiet retains the final summary. --json emits one object. --output writes JSON even in a dry run. Choose a fresh path in an existing directory outside ROOT, distinct from every proposed destination. Report failure takes priority over other exit codes. A failed copy may leave only the terminal result.

File IDs follow sorted top-level names and may have gaps. Zero identifies a scan-wide issue. IDs can change between runs. Reports omit names, paths, prefixes, payloads and raw system errors, so they cannot identify files by name. They disclose sizes, operation, order, status and counts. Protect reports and terminal history. Copied files retain their original names and data.

## Links

- Website: [mc0de.com](https://mc0de.com/)
- Source code: [github.com/ximoex/mc0de-file-commander](https://github.com/ximoex/mc0de-file-commander)
- npm: [npmjs.com/package/mc0de-file-commander](https://www.npmjs.com/package/mc0de-file-commander)

© 2026 mC0de. Released under the MIT License.
