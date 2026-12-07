@functional @FR-2 @FR-4
Feature: Ingest telemetry readings

  Background:
    Given the clock is 10:00
    And Tenant A registered:
      | asset | source |
      | A1    | S1     |
      | A2    | S2     |

  Scenario: Zero watts is a valid reading
    When readings arrive:
      | arrival | source | event | measured | watts | expect   |
      | 10:09   | S2     | e3    | 10:09    | 0     | accepted |
    Then latest readings are:
      | at    | asset | status | kW | measured |
      | 10:10 | A2    | FRESH  | 0  | 10:09    |

  Scenario: Same event from the same source is kept once
    When readings arrive:
      | arrival | source | event | measured | watts | expect    |
      | 10:09   | S1     | e1    | 10:08    | 40000 | accepted  |
      | 10:09   | S1     | e1    | 10:08    | 40000 | duplicate |
      | 10:10   | S1     | e1    | 10:08    | 99000 | duplicate |
    Then history of A1 is:
      | measured | source | kW |
      | 10:08    | S1     | 40 |

  Scenario: Same event ID from different sources
    When readings arrive:
      | arrival | source | event | measured | watts | expect   |
      | 10:09   | S1     | e1    | 10:08    | 40000 | accepted |
      | 10:09   | S2     | e1    | 10:08    | 10000 | accepted |
    Then history of A1 is:
      | measured | source | kW |
      | 10:08    | S1     | 40 |
    And history of A2 is:
      | measured | source | kW |
      | 10:08    | S2     | 10 |

  Scenario: A late reading joins history but not latest
    When readings arrive:
      | arrival | source | event | measured | watts | expect   |
      | 10:09   | S1     | e1    | 10:08    | 40000 | accepted |
      | 10:09   | S1     | e2    | 10:05    | 38000 | accepted |
    Then history of A1 is:
      | measured | source | kW |
      | 10:05    | S1     | 38 |
      | 10:08    | S1     | 40 |
    And latest readings are:
      | at    | asset | status | kW | measured |
      | 10:10 | A1    | FRESH  | 40 | 10:08    |

  Scenario Outline: Rejected readings change nothing
    When readings arrive:
      | arrival | source   | event | measured   | watts   | expect   | code   |
      | 10:09   | <source> | e9    | <measured> | <watts> | <expect> | <code> |
    Then A1 has no history

    Examples:
      | source | measured | watts | expect   | code                      |
      | S9     | 10:08    | 1000  | rejected | UNKNOWN_SOURCE            |
      | S1     | 09:59    | 1000  | rejected | OUTSIDE_ASSIGNMENT_WINDOW |
      | S1     | 10:08    | -1    | invalid  | INVALID_REQUEST           |

    @beyond-spec
    Examples: Device clock ahead of server by more than the skew tolerance
      | source | measured | watts | expect   | code               |
      | S1     | 10:15    | 1000  | rejected | FUTURE_MEASUREMENT |
