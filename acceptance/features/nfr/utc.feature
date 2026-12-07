@nfr @NFR-1
Feature: All times are UTC

  Background:
    Given the clock is 10:00
    And Tenant A registered A1 with source S1
    And the clock is 10:09

  Scenario: An offset timestamp is stored as the same instant, returned in UTC
    When S1 reports e1 measured "18:08:00+08:00" with 40000 W
    Then the reading is accepted
    And history of A1 is:
      | measured | source | kW |
      | 10:08    | S1     | 40 |

  Scenario: A timestamp without an offset is rejected
    When S1 reports e1 measured "10:08:00" with 40000 W
    Then the reading is invalid
