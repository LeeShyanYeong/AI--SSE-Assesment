@functional @FR-6 @FR-7
Feature: Replace an inverter's telemetry source

  Background:
    Given the clock is 10:00
    And Tenant A registered A1 with source S1
    And readings arrive:
      | arrival | source | event | measured | watts |
      | 10:09   | S1     | e1    | 10:08    | 40000 |
    And Tenant A replaced the source of A1 with S4 at 10:21

  Scenario: Same asset, new source, monitoring restarts
    Then A1 has assignments:
      | source | from  | to    |
      | S1     | 10:00 | 10:21 |
      | S4     | 10:21 |       |
    And latest readings are:
      | at    | asset | status     | source |
      | 10:21 | A1    | NO_READING | S4     |
    And history of A1 is:
      | measured | source | kW |
      | 10:08    | S1     | 40 |

  Scenario Outline: A source is valid only inside its window
    When readings arrive:
      | arrival | source   | event | measured   | watts | expect   |
      | 10:23   | <source> | e9    | <measured> | 1000  | <expect> |

    Examples:
      | source | measured | expect   |
      | S1     | 10:20:59 | accepted |
      | S1     | 10:21    | rejected |
      | S4     | 10:20:59 | rejected |
      | S4     | 10:21    | accepted |

  Scenario: A late reading from the old source updates history only
    When readings arrive:
      | arrival | source | event | measured | watts | expect   |
      | 10:22   | S1     | e5    | 10:19    | 36000 | accepted |
    Then latest readings are:
      | at    | asset | status     |
      | 10:22 | A1    | NO_READING |
    And history of A1 is:
      | measured | source | kW |
      | 10:08    | S1     | 40 |
      | 10:19    | S1     | 36 |

  Scenario Outline: The new source must never have been used
    Given Tenant A registered A2 with source S2
    When Tenant A replaces the source of A1 with <source>
    Then it is rejected with 409 SOURCE_IN_USE
    And A1 has one active source S4

    Examples:
      | source | used by          |
      | S2     | another asset    |
      | S1     | retired from A1  |
      | S4     | active on A1     |

  @beyond-spec
  Scenario: Two replacements cannot share one instant
    When Tenant A replaces the source of A1 with S5
    Then it is rejected with 409 REPLACEMENT_CONFLICT
    And A1 has one active source S4
    When the clock is 10:21:01
    And Tenant A replaces the source of A1 with S5
    Then the response is 200
    And A1 has assignments:
      | source | from     | to       |
      | S1     | 10:00    | 10:21    |
      | S4     | 10:21    | 10:21:01 |
      | S5     | 10:21:01 |          |

  @beyond-spec
  Scenario: A replacement cannot cut off a reading the old source already delivered
    Given readings arrive:
      | arrival | source | event | measured | watts | expect   |
      | 10:25   | S4     | e8    | 10:25:20 | 1000  | accepted |
    When Tenant A replaces the source of A1 with S5
    Then it is rejected with 409 REPLACEMENT_CONFLICT
    And A1 has one active source S4
    When the clock is 10:25:21
    And Tenant A replaces the source of A1 with S5
    Then the response is 200
    And history of A1 is:
      | measured | source | event | kW |
      | 10:08    | S1     | e1    | 40 |
      | 10:25:20 | S4     | e8    | 1  |

  @beyond-spec
  Scenario: An invalid body is refused before the asset is looked up
    When a caller with token "tenant-a-token" sends POST /inverters/NOPE/replace
    Then it is rejected with 400 INVALID_REQUEST
