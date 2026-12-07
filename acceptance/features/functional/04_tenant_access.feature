@functional @FR-5
Feature: Tenant isolation

  Background:
    Given the clock is 10:00
    And Tenant A registered A1 with source S1
    And readings arrive:
      | arrival | source | event | measured | watts |
      | 10:09   | S1     | e1    | 10:08    | 40000 |

  Scenario Outline: Another tenant cannot read the asset
    When Tenant B requests the <view> of A1
    Then the request is denied

    Examples:
      | view    |
      | details |
      | latest  |
      | history |

  Scenario: A denied replacement changes nothing
    Given the clock is 10:21
    When Tenant B replaces the source of A1 with S4
    Then the request is denied
    And A1 has assignments:
      | source | from  | to |
      | S1     | 10:00 |    |
    And readings arrive:
      | arrival | source | event | measured | watts | expect   | code           |
      | 10:22   | S1     | e2    | 10:22    | 1000  | accepted |                |
      | 10:22   | S4     | e3    | 10:22    | 1000  | rejected | UNKNOWN_SOURCE |
