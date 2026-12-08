# Check every requirement by hand with curl

Every requirement, one call at a time. The comment beside each call says what to expect.

Start the app first (`npm run start:all`, see the [README](../README.md)). Use bash, which on Windows is Git Bash. In PowerShell the JSON quoting of the `POST` lines breaks, so do the same steps in the web UI instead.

```sh
B=http://localhost:8080
A="Authorization: Bearer tenant-a-token"     # Tenant A operator
TB="Authorization: Bearer tenant-b-token"    # Tenant B operator
J="Content-Type: application/json"

# Req. 1: register A1 with S1 and A2 with S2.                    -> 201, with assignedFrom
curl -X POST -H "$A" -H "$J" -d '{"assetId":"A1","telemetrySourceId":"S1"}' $B/plants/P-A/inverters
curl -X POST -H "$A" -H "$J" -d '{"assetId":"A2","telemetrySourceId":"S2"}' $B/plants/P-A/inverters

# Req. 3: no reading yet.                                         -> "status":"NO_READING", powerKw null
curl -H "$A" $B/inverters/A1/latest

# Req. 1, 2: send readings, then read them.                       -> 6 x 201 ACCEPTED
node simulator/simulate.mjs --source S1 --source S2 --rounds 3 --interval 2 --profile flat
curl -H "$A" $B/inverters/A1/latest      # FRESH, the last S1 value in kW, with its measuredAt
curl -H "$A" $B/inverters/A1/history     # three S1 readings, oldest first, each with its source

# Req. 4: duplicates and late readings.
node simulator/simulate.mjs --source S1 --rounds 3 --interval 1 --profile flat --duplicate-rate 1
#   each reading: 201 ACCEPTED, then 200 DUPLICATE; history grows by 3, not 6
node simulator/simulate.mjs --source S2 --rounds 4 --interval 1 --profile flat --late-rate 0.5 --seed 7
#   [late] readings are accepted; A2's latest stays the newest by measuredAt

# Req. 5: Tenant B is denied.                                     -> 404 NOT_FOUND each time
curl -H "$TB" $B/inverters/A1
curl -H "$TB" $B/inverters/A1/latest
curl -H "$TB" $B/inverters/A1/history
curl -X POST -H "$TB" -H "$J" -d '{"newTelemetrySourceId":"S4"}' $B/inverters/A1/replace

# Req. 6, 7: replace S1 with S4.                                  -> 200, previous S1, now S4, replacedAt
curl -X POST -H "$A" -H "$J" -d '{"newTelemetrySourceId":"S4"}' $B/inverters/A1/replace
curl -H "$A" $B/inverters/A1/latest      # NO_READING, source S4
node simulator/simulate.mjs --source S1 --rounds 1 --profile flat
#   422 OUTSIDE_ASSIGNMENT_WINDOW, exit code 1: the expected result
node simulator/simulate.mjs --source S4 --rounds 2 --interval 1 --profile flat
#   201 ACCEPTED; A1 is FRESH from S4; its history holds S1 and S4 readings
curl -H "$A" $B/inverters/A1             # S1's window ends where S4's begins

# Refusals.
curl -X POST -H "$A" -H "$J" -d '{"newTelemetrySourceId":"S2"}' $B/inverters/A1/replace
#   409 SOURCE_IN_USE: A2 uses S2
node simulator/simulate.mjs --source S9 --rounds 1
#   422 UNKNOWN_SOURCE, exit code 1

# Req. 3: send nothing for more than 5 minutes.                   -> "status":"STALE", same value and time
curl -H "$A" $B/inverters/A1/latest
```

The simulator always measures readings at the current time. To choose the measurement time yourself, set the app's clock: see "Try your own timed case" in the [README](../README.md).
