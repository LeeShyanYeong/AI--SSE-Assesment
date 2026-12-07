@nfr @NFR-2
Feature: Every business endpoint is authenticated

  Scenario Outline: No credentials
    When an anonymous caller sends <method> <path>
    Then the response is 401

    Examples:
      | method | path                  |
      | POST   | /plants/P-A/inverters |
      | GET    | /inverters/A1         |
      | GET    | /inverters/A1/latest  |
      | GET    | /inverters/A1/history |
      | POST   | /inverters/A1/replace |
      | POST   | /telemetry/readings   |

  Scenario: Unknown token
    When a caller with token "forged" sends GET /inverters/A1
    Then the response is 401

  Scenario Outline: A valid token of the wrong kind
    When a caller with token "<token>" sends <method> <path>
    Then it is rejected with 403 FORBIDDEN

    Examples:
      | token                   | method | path                  |
      | tenant-a-token          | POST   | /telemetry/readings   |
      | telemetry-gateway-token | GET    | /inverters/A1         |
      | telemetry-gateway-token | POST   | /inverters/A1/replace |
      | telemetry-gateway-token | POST   | /plants/P-A/inverters |

  Scenario: Health is open
    When an anonymous caller sends GET /health
    Then the response is 200
