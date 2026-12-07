@functional @FR-2 @FR-3
Feature: Latest reading, history and freshness

  Background:
    Given the clock is 10:00
    And Tenant A registered:
      | asset | source |
      | A1    | S1     |
      | A2    | S2     |
    And readings arrive:
      | arrival | source | event | measured | watts |
      | 10:09   | S1     | e1    | 10:08    | 40000 |
      | 10:09   | S1     | e2    | 10:05    | 38000 |

  Scenario: Fresh up to and including five minutes after measurement
    Then latest readings are:
      | at       | asset | status     | kW | measured |
      | 10:10    | A1    | FRESH      | 40 | 10:08    |
      | 10:13    | A1    | FRESH      | 40 | 10:08    |
      | 10:13:01 | A1    | STALE      | 40 | 10:08    |
      | 10:20    | A1    | STALE      | 40 | 10:08    |
      | 10:20    | A2    | NO_READING |    |          |

  Scenario: History is oldest first, in kW, with its source
    Then history of A1 is:
      | measured | source | event | kW |
      | 10:05    | S1     | e2    | 38 |
      | 10:08    | S1     | e1    | 40 |

  Scenario: Watts convert to kW without rounding
    When readings arrive:
      | arrival | source | event | measured | watts |
      | 10:10   | S2     | e5    | 10:10    | 12345 |
    Then latest readings are:
      | asset | status | kW     | measured |
      | A2    | FRESH  | 12.345 | 10:10    |
