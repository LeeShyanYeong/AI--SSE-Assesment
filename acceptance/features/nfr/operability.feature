@nfr @NFR-4
Feature: Uniform errors and traceable requests

  Scenario: Errors share one shape
    Given the clock is 10:00
    When Tenant A registers A1 under plant NOPE with source S1
    Then the request is denied
    And the error has a code and a message

  Scenario: Every response carries a request ID
    When an anonymous caller sends GET /health
    Then the response has header X-Request-Id
