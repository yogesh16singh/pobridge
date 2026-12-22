# POBridge evaluation report

Generated 2026-12-21T07:25:20.138Z. Finished 2026-12-21T07:25:52.220Z.

20 passed, 0 failed, 27321 ms total.

| Scenario | Result | Duration |
| --- | --- | ---: |
| 01 Importing 40 valid POs | pass | 3148 ms |
| 02 Duplicate marketplace deliveries | pass | 816 ms |
| 03 Concurrent workers | pass | 780 ms |
| 04 Two missing OMS orders | pass | 3924 ms |
| 05 Unknown SKU | pass | 571 ms |
| 06 Invalid quantity | pass | 518 ms |
| 07 Rate limiting | pass | 1662 ms |
| 08 Temporary API failure | pass | 1820 ms |
| 09 Timeout after remote commit | pass | 2098 ms |
| 10 Worker restart after remote commit | pass | 1839 ms |
| 11 Redis interruption and outbox recovery | pass | 873 ms |
| 12 Amended PO | pass | 1327 ms |
| 13 Cancelled PO | pass | 1644 ms |
| 14 Quantity and price discrepancies | pass | 644 ms |
| 15 Partial pagination failure | pass | 2022 ms |
| 16 Expired integration authentication | pass | 215 ms |
| 17 Stale revisions | pass | 905 ms |
| 18 Outdated approvals | pass | 1342 ms |
| 19 Cross-brand access attempts | pass | 282 ms |
| 20 Incomplete reconciliation scans | pass | 891 ms |

