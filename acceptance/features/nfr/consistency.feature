@nfr @NFR-3
Feature: Consistent under concurrency and failure

  Background:
    Given the clock is 10:00
    And Tenant A registered A1 with source S1
    And the clock is 10:09

  Scenario: The same event sent concurrently is stored once
    When S1 sends e1 measured 10:08 with 40000 W 10 times at once
    Then 1 accepted and 9 duplicates
    And history of A1 is:
      | measured | source | kW |
      | 10:08    | S1     | 40 |

  Scenario: Concurrent replacements leave one active source
    Given the clock is 10:21
    When Tenant A replaces the source of A1 with S4 and S5 at once
    Then exactly one replacement succeeds
    And A1 has exactly one active source

  Scenario: A failed replacement rolls back completely
    Given the clock is 10:21
    And the next replacement fails after closing the old assignment
    When Tenant A replaces the source of A1 with S4
    Then the response is 500
    And A1 has assignments:
      | source | from  | to |
      | S1     | 10:00 |    |
    And readings arrive:
      | arrival | source | event | measured | watts | expect   | code           |
      | 10:22   | S1     | e2    | 10:22    | 1000  | accepted |                |
      | 10:22   | S4     | e3    | 10:22    | 1000  | rejected | UNKNOWN_SOURCE |
