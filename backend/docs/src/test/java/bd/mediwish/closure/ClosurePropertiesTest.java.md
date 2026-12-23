# `ClosurePropertiesTest.java`

Source: [`src/test/java/bd/mediwish/closure/ClosurePropertiesTest.java`](../../../../../../../src/test/java/bd/mediwish/closure/ClosurePropertiesTest.java)

`ClosureProperties` (Ticket 47 U-B6): the sweep is on every minute by default and both settings can be overridden. A missing, zero or negative interval is refused with a constant message, also when the sweep is off. `ClosureConfiguration.StartCheck` applies the rule in the phase before the web server starts.
