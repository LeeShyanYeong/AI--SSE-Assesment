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
