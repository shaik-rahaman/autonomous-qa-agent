@GEN-27
Feature: Login to test site

  Scenario: GEN-27 Login to test site
    Given Open login page
    When Enter Admin
    And Enter password <PASSWORD>
    And Click login button
    Then verify login by checking the text "Dashboard".
# checksum: 398c94c16e19aadc
