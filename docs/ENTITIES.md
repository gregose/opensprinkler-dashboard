# OpenSprinkler Entity Map

Reference for the `vinteo/hass-opensprinkler` entity naming. Values below are
from the author's install (14 stations; program prefix
`garage_opensprinkler_morning_watering`) — **your program prefix and zone names
will differ**. The dashboard and cards derive these at runtime, so you don't
need to edit anything; this doc is just for understanding the entities.

Generated from HA Developer Tools → States, filtered to `opensprinkler` device.

## Naming patterns

The `vinteo/hass-opensprinkler` integration generates entity IDs deterministically:

| Entity type       | Pattern                                              |
|-------------------|------------------------------------------------------|
| Station running   | `binary_sensor.opensprinkler_sNN_station_running`    |
| Station status    | `sensor.opensprinkler_sNN_station_status`            |
| Station enabled   | `switch.opensprinkler_sNN_station_enabled`           |
| Controller enable | `switch.opensprinkler_enabled`                       |
| Controller paused | `binary_sensor.opensprinkler_paused`                 |
| Rain delay active | `binary_sensor.opensprinkler_rain_delay_active`      |
| Rain delay end    | `sensor.opensprinkler_rain_delay_stop_time`          |
| Water level       | `sensor.opensprinkler_water_level`                   |
| Last run          | `sensor.opensprinkler_last_run`                      |
| Pause end time    | `sensor.opensprinkler_pause_end_time`                |
| Current draw      | `sensor.opensprinkler_current_draw`                  |

**Program entities** include the HA area name and program slug:

| Entity type          | Pattern                                                         |
|----------------------|-----------------------------------------------------------------|
| Program enabled      | `switch.{area}_{integration}_{program_slug}_program_enabled`    |
| Program running      | `binary_sensor.{area}_{integration}_{program_slug}_program_running` |
| Station duration     | `number.{area}_{integration}_{program_slug}_sNN_station_duration` |
| Start time           | `time.{area}_{integration}_{program_slug}_start_time`          |
| Program name (text)  | `text.{area}_{integration}_{program_slug}_program_name`        |

For this installation: `area=garage`, `integration=opensprinkler`, `program_slug=morning_watering`
→ prefix: `garage_opensprinkler_morning_watering`

## Controller

| Entity ID                                      | Description              | State (sample) |
|------------------------------------------------|--------------------------|----------------|
| `switch.opensprinkler_enabled`                 | Controller enable        | on             |
| `binary_sensor.opensprinkler_paused`           | Paused                   | off            |
| `binary_sensor.opensprinkler_rain_delay_active`| Rain delay active        | off            |
| `sensor.opensprinkler_rain_delay_stop_time`    | Rain delay end (ts)      | unknown        |
| `sensor.opensprinkler_water_level`             | Water level %            | 100            |
| `sensor.opensprinkler_last_run`                | Last run timestamp       | 2026-07-11…    |
| `sensor.opensprinkler_pause_end_time`          | Pause end timestamp      | unknown        |
| `sensor.opensprinkler_current_draw`            | Current draw (mA)        | 0              |
| `sensor.opensprinkler_flow_rate`               | Flow rate L/min          | unknown        |
| `binary_sensor.opensprinkler_sensor_1_active`  | Sensor 1 (unused)        | off            |
| `binary_sensor.opensprinkler_sensor_2_active`  | Sensor 2 (unused)        | off            |

## Stations (S01–S16)

S15 and S16 are physically unused (`switch.*_enabled` = off). S01–S14 are active.

| Station | Running sensor                              | Status sensor                            | Enable switch                          |
|---------|---------------------------------------------|------------------------------------------|----------------------------------------|
| S01     | `binary_sensor.opensprinkler_s01_station_running` | `sensor.opensprinkler_s01_station_status` | `switch.opensprinkler_s01_station_enabled` |
| S02     | `binary_sensor.opensprinkler_s02_station_running` | `sensor.opensprinkler_s02_station_status` | `switch.opensprinkler_s02_station_enabled` |
| S03     | `binary_sensor.opensprinkler_s03_station_running` | `sensor.opensprinkler_s03_station_status` | `switch.opensprinkler_s03_station_enabled` |
| S04     | `binary_sensor.opensprinkler_s04_station_running` | `sensor.opensprinkler_s04_station_status` | `switch.opensprinkler_s04_station_enabled` |
| S05     | `binary_sensor.opensprinkler_s05_station_running` | `sensor.opensprinkler_s05_station_status` | `switch.opensprinkler_s05_station_enabled` |
| S06     | `binary_sensor.opensprinkler_s06_station_running` | `sensor.opensprinkler_s06_station_status` | `switch.opensprinkler_s06_station_enabled` |
| S07     | `binary_sensor.opensprinkler_s07_station_running` | `sensor.opensprinkler_s07_station_status` | `switch.opensprinkler_s07_station_enabled` |
| S08     | `binary_sensor.opensprinkler_s08_station_running` | `sensor.opensprinkler_s08_station_status` | `switch.opensprinkler_s08_station_enabled` |
| S09     | `binary_sensor.opensprinkler_s09_station_running` | `sensor.opensprinkler_s09_station_status` | `switch.opensprinkler_s09_station_enabled` |
| S10     | `binary_sensor.opensprinkler_s10_station_running` | `sensor.opensprinkler_s10_station_status` | `switch.opensprinkler_s10_station_enabled` |
| S11     | `binary_sensor.opensprinkler_s11_station_running` | `sensor.opensprinkler_s11_station_status` | `switch.opensprinkler_s11_station_enabled` |
| S12     | `binary_sensor.opensprinkler_s12_station_running` | `sensor.opensprinkler_s12_station_status` | `switch.opensprinkler_s12_station_enabled` |
| S13     | `binary_sensor.opensprinkler_s13_station_running` | `sensor.opensprinkler_s13_station_status` | `switch.opensprinkler_s13_station_enabled` |
| S14     | `binary_sensor.opensprinkler_s14_station_running` | `sensor.opensprinkler_s14_station_status` | `switch.opensprinkler_s14_station_enabled` |
| S15 (unused) | `binary_sensor.opensprinkler_s15_station_running` | `sensor.opensprinkler_s15_station_status` | `switch.opensprinkler_s15_station_enabled` |
| S16 (unused) | `binary_sensor.opensprinkler_s16_station_running` | `sensor.opensprinkler_s16_station_status` | `switch.opensprinkler_s16_station_enabled` |

### Running sensor attributes (when active)

```
start_time: "2026-07-11T16:00:00+00:00"   # ISO timestamp
end_time:   "2026-07-11T16:15:00+00:00"   # ISO timestamp
running_program_id: 0
```

Both are `null` when idle. Use `end_time - now()` for remaining time.

## Program: Morning Watering

| Entity ID                                                        | Description              |
|------------------------------------------------------------------|--------------------------|
| `switch.garage_opensprinkler_morning_watering_program_enabled`   | Enable/disable program   |
| `binary_sensor.garage_opensprinkler_morning_watering_program_running` | Program running     |
| `switch.garage_opensprinkler_morning_watering_program_use_weather` | Use weather adjustment |
| `time.garage_opensprinkler_morning_watering_start_time`          | Start time (04:26)       |
| `select.garage_opensprinkler_morning_watering_start_time_offset_type` | Sunrise offset type |
| `number.garage_opensprinkler_morning_watering_start_time_offset` | Offset from sunrise (min)|
| `select.garage_opensprinkler_morning_watering_type`              | Weekly / Interval        |
| `select.garage_opensprinkler_morning_watering_restrictions`      | None / Odd / Even days   |
| `number.garage_opensprinkler_morning_watering_sNN_station_duration` | Per-station duration (min) |

### Station durations in Morning Watering program

| Station | Duration (min) |
|---------|---------------|
| S01     | 15            |
| S02     | 15            |
| S03     | 20            |
| S04     | 20            |
| S05     | 15            |
| S06     | 15            |
| S07     | 15            |
| S08     | 15            |
| S09     | 15            |
| S10     | 25            |
| S11     | 25            |
| S12     | 25            |
| S13     | 15            |
| S14     | 10            |
| S15     | 15            |
| S16     | 15            |

## Required HA Helper

Create in **Settings → Helpers → Number**:

| Field     | Value                               |
|-----------|-------------------------------------|
| Entity ID | `input_number.opensprinkler_manual_duration` |
| Name      | OpenSprinkler Manual Run Duration   |
| Min       | 1                                   |
| Max       | 60                                  |
| Step      | 1                                   |
| Unit      | min                                 |
