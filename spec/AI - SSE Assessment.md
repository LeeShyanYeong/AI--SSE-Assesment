# Inverter monitoring assessment

Build a local app that lets an operations engineer register a solar inverter, monitor its power readings, and replace it when needed. Use synthetic data and two test identities, one for each tenant. You can use an API or a simple screen.

## RunDo background

RunDo PMMS helps solar operations teams manage plants and monitor their equipment. A solar inverter converts direct current from solar panels into alternating current. It can report how much power it produces at a given moment, in watts.

In RunDo, the asset record identifies the inverter and the plant it belongs to. Incoming readings identify the inverter by a separate device ID from the telemetry system. Device Monitoring links that ID to the asset so an operator can see what the inverter last reported and when it was measured. An inverter can be registered before it sends its first reading.

When RunDo replaces an inverter, it keeps the logical device record and changes the physical serial number. This exercise models replacement by switching the telemetry source ID on the same asset. Use simulated readings. Each tenant represents a separate customer workspace.

## Requirements

1. **Register an inverter under a plant.** Give it an asset ID and a separate telemetry source ID. Use the telemetry source ID to match incoming readings to the asset.
2. **Show the latest power and its history.** Accept readings in watts and show them in kilowatts. Include the measurement time. Select the latest reading by measurement time and order the history from oldest to newest.
3. **Show freshness.** A reading is fresh when its measurement time is at most five minutes old. After five minutes, show the last value and measurement time with a stale status. Show a separate state when the inverter has no readings. Zero watts is a valid reading.
4. **Handle duplicate and late readings.** When the same event ID arrives again for the same telemetry source, keep one history entry. Store late readings in history without replacing a newer reading as the latest.
5. **Enforce tenant access.** Reject requests from Tenant B to read a Tenant A asset, read its latest reading or history, or replace its telemetry source. A denied replacement leaves the asset and its source assignment intact.
6. **Replace an inverter.** Switch the asset to a new, unused telemetry source ID without changing its asset ID. The old source is valid for measurements taken before replacement. The new source is valid from the replacement time, including that instant. Reject readings measured outside their source’s assignment period.
7. **Keep monitoring correct after replacement.** Keep valid readings from both sources in the asset’s history, with the source ID on each entry. The latest reading and freshness status use the active source. After replacement, show no reading yet until the new source reports a valid reading. A valid late reading from the old source updates history.

## Acceptance fixture

Before 10:05, register A1, A2, and A3 under Tenant A with telemetry sources S1, S2, and S3. Submit the rows in order at the listed arrival times. All times are UTC on the same day. Use a controllable clock or an explicit time input so the results can be reproduced.

| Telemetry source | Event ID | Measurement time | Arrival time | Power |
| --- | --- | --- | --- | ---: |
| S1 | `e1` | 10:08 | 10:09 | 40,000 W |
| S1 | `e2` | 10:05 | 10:09 | 38,000 W |
| S1 | `e1` | 10:08 | 10:09 | 40,000 W |
| S2 | `e3` | 10:09 | 10:09 | 0 W |
| S3 | `e4` | 10:08 | 10:20 | 20,000 W |

| Check | Expected result |
| --- | --- |
| A1 at 10:10 | Fresh **40 kW at 10:08**. Exactly two history entries, **38 kW at 10:05**, then **40 kW at 10:08**. |
| A2 at 10:10 | Fresh **0 kW at 10:09**. |
| A3 at 10:10 | No reading yet. |
| A1 at 10:13 | Fresh **40 kW at 10:08**. |
| A1 at 10:20 | Stale **40 kW at 10:08**. |
| A3 at 10:20, after the last row arrives | Stale **20 kW at 10:08**. |
| A1 queried as Tenant B | Asset details, latest reading, and history are denied. |

### Replacement fixture

At **10:21**, try to replace A1’s source with S4 as Tenant B. Expect the request to be denied and A1 to remain assigned to S1. Then make the same request as Tenant A at **10:21**. A1 keeps its asset ID and its two history entries from S1. Its active source is now S4 and monitoring shows **no reading yet**.

| Telemetry source | Event ID | Measurement time | Arrival time | Power | Expected result |
| --- | --- | --- | --- | ---: | --- |
| S1 | `e5` | 10:19 | 10:22 | 36,000 W | Accepted into history. Monitoring still shows no reading yet for S4. |
| S1 | `e6` | 10:21 | 10:23 | 35,000 W | Rejected. S1’s assignment ended at 10:21. |
| S4 | `e7` | 10:20 | 10:23 | 42,000 W | Rejected. S4’s assignment started at 10:21. |
| S4 | `e1` | 10:21 | 10:24 | 41,000 W | Accepted. Monitoring shows a fresh **41 kW at 10:21** from S4. |

At **10:24**, A1’s history contains exactly four readings, in this order. The source and event ID together distinguish the two `e1` readings.

| Measurement time | Source | Power |
| --- | --- | ---: |
| 10:05 | S1 | 38 kW |
| 10:08 | S1 | 40 kW |
| 10:19 | S1 | 36 kW |
| 10:21 | S4 | 41 kW |

## Submission

Submit the repo with commands to deploy the app from a clean checkout, replay the fixture, and verify the expected results through the running app. A local deployment is enough.
