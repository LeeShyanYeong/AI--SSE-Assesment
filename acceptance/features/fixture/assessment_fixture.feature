@fixture @functional
Feature: Assessment acceptance fixture
  The spec's fixture, row for row. All times UTC on the fixture day.

  Background:
    Given the clock is 10:00
    And Tenant A registered:
      | asset | source |
      | A1    | S1     |
      | A2    | S2     |
      | A3    | S3     |

  Scenario: Monitoring
    When readings arrive:
      | arrival | source | event | measured | watts | expect    |
      | 10:09   | S1     | e1    | 10:08    | 40000 | accepted  |
      | 10:09   | S1     | e2    | 10:05    | 38000 | accepted  |
      | 10:09   | S1     | e1    | 10:08    | 40000 | duplicate |
      | 10:09   | S2     | e3    | 10:09    | 0     | accepted  |
    Then latest readings are:
      | at    | asset | status     | kW | measured |
      | 10:10 | A1    | FRESH      | 40 | 10:08    |
      | 10:10 | A2    | FRESH      | 0  | 10:09    |
      | 10:10 | A3    | NO_READING |    |          |
      | 10:13 | A1    | FRESH      | 40 | 10:08    |
      | 10:20 | A1    | STALE      | 40 | 10:08    |
    And history of A1 is:
      | measured | source | kW |
      | 10:05    | S1     | 38 |
      | 10:08    | S1     | 40 |
    When readings arrive:
      | arrival | source | event | measured | watts | expect   |
      | 10:20   | S3     | e4    | 10:08    | 20000 | accepted |
    Then latest readings are:
      | at    | asset | status | kW | measured |
      | 10:20 | A3    | STALE  | 20 | 10:08    |
    And Tenant B is denied the details, latest and history of A1

  Scenario: Replacement
    Given readings arrive:
      | arrival | source | event | measured | watts |
      | 10:09   | S1     | e1    | 10:08    | 40000 |
      | 10:09   | S1     | e2    | 10:05    | 38000 |
      | 10:09   | S1     | e1    | 10:08    | 40000 |
      | 10:09   | S2     | e3    | 10:09    | 0     |
      | 10:20   | S3     | e4    | 10:08    | 20000 |
    And the clock is 10:21
    When Tenant B replaces the source of A1 with S4
    Then the request is denied
    And A1 has one active source S1
    When Tenant A replaces the source of A1 with S4
    Then the response is 200
    And A1 has one active source S4
    And A1 has assignments:
      | source | from  | to    |
      | S1     | 10:00 | 10:21 |
      | S4     | 10:21 |       |
    And latest readings are:
      | asset | status     | source |
      | A1    | NO_READING | S4     |
    And history of A1 is:
      | measured | source | kW |
      | 10:05    | S1     | 38 |
      | 10:08    | S1     | 40 |
    When readings arrive:
      | arrival | source | event | measured | watts | expect   |
      | 10:22   | S1     | e5    | 10:19    | 36000 | accepted |
    Then latest readings are:
      | asset | status     | source |
      | A1    | NO_READING | S4     |
    When readings arrive:
      | arrival | source | event | measured | watts | expect   | code                      |
      | 10:23   | S1     | e6    | 10:21    | 35000 | rejected | OUTSIDE_ASSIGNMENT_WINDOW |
      | 10:23   | S4     | e7    | 10:20    | 42000 | rejected | OUTSIDE_ASSIGNMENT_WINDOW |
      | 10:24   | S4     | e1    | 10:21    | 41000 | accepted |                           |
    Then latest readings are:
      | asset | status | kW | measured | source |
      | A1    | FRESH  | 41 | 10:21    | S4     |
    And history of A1 is:
      | measured | source | event | kW |
      | 10:05    | S1     | e2    | 38 |
      | 10:08    | S1     | e1    | 40 |
      | 10:19    | S1     | e5    | 36 |
      | 10:21    | S4     | e1    | 41 |
