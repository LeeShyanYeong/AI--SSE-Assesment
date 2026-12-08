@functional @FR-1
Feature: Register an inverter under a plant

  Background:
    Given the clock is 10:00

  Scenario: A new inverter starts with no reading
    When Tenant A registers A1 with source S1
    Then the response is 201
    And A1 has assignments:
      | source | from  | to |
      | S1     | 10:00 |    |
    And latest readings are:
      | asset | status     | source |
      | A1    | NO_READING | S1     |

  Scenario Outline: Registration conflicts
    Given Tenant A registered A1 with source S1
    When <tenant> registers <asset> with source <source>
    Then it is rejected with 409 <code>

    Examples:
      | tenant   | asset | source | code           |
      | Tenant A | A2    | S1     | SOURCE_IN_USE  |
      | Tenant B | B1    | S1     | SOURCE_IN_USE  |
      | Tenant A | A1    | S2     | ASSET_ID_TAKEN |

  @beyond-spec
  Scenario: A retired source can be registered again, by any tenant
    Given Tenant A registered A1 with source S1
    And Tenant A replaced the source of A1 with S2 at 10:05
    When Tenant B registers B1 with source S1
    Then the response is 201
    And A1 has assignments:
      | source | from  | to    |
      | S1     | 10:00 | 10:05 |
      | S2     | 10:05 |       |
    And latest readings are:
      | asset | tenant   | status     | source |
      | B1    | Tenant B | NO_READING | S1     |
    When readings arrive:
      | arrival | source | event | measured | watts | expect   |
      | 10:06   | S1     | e1    | 10:04    | 1000  | accepted |
      | 10:06   | S1     | e2    | 10:05    | 2000  | accepted |
    Then history of A1 is:
      | measured | source | event | kW |
      | 10:04    | S1     | e1    | 1  |
    And history of B1 is:
      | tenant   | measured | source | event | kW |
      | Tenant B | 10:05    | S1     | e2    | 2  |

  @beyond-spec
  Scenario: Asset IDs are unique per tenant only
    Given Tenant A registered A1 with source S1
    When Tenant B registers A1 with source S2
    Then the response is 201

  Scenario: Another tenant's plant
    When Tenant B registers B1 under plant P-A with source S9
    Then the request is denied

  @beyond-spec
  Scenario: An invalid body is refused before the plant is looked up
    When a caller with token "tenant-a-token" sends POST /plants/NOPE/inverters
    Then it is rejected with 400 INVALID_REQUEST
