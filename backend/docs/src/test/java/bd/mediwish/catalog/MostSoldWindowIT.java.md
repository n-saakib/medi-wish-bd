# `MostSoldWindowIT.java`

Source: [`src/test/java/bd/mediwish/catalog/MostSoldWindowIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/MostSoldWindowIT.java)

Ticket 49 E2E-49-12 (tag `contract`), written test-first: the edges of the window `[D-30 00:00, D 00:00)` Dhaka, anchored on `orders.placed_at` (a Delivered or collection time is not the anchor), Orders that qualify only at a later run, the run day outside the window and inside it the next day, and the recorded consequence for an Order placed at the first window instant. Each row has its own Product and is read through its stored units; every time is measured from `T0`; the window-moving method is last.
