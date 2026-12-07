@nfr @NFR-5 @performance
Feature: Responsive at small scale
  Local single instance. Run on its own.

  Background:
    Given the clock is 10:00
    And Tenant A registered A1 with source S1
    And the clock is 10:30

  Scenario: Ingestion
    When 200 readings from S1 arrive one after another
    Then p95 response time is at most 200 ms

  Scenario: Monitoring queries
    Given 200 readings from S1 arrive one after another
    When the latest of A1 is read 100 times
    Then p95 response time is at most 100 ms
    When the history of A1 is read 50 times
    Then p95 response time is at most 200 ms
