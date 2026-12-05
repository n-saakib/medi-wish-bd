# `CatalogVersionMidnightIT.java`

Ticket 20 T5. A Product Discount starts tomorrow. Before the business date moves, the version route reports today and `/api/discounted-products` is empty. After `MovableDiscountCalendar` crosses Asia/Dhaka midnight (no write), the route reports the new `businessDate` with the same version and generation, and the offers read includes the Product. This is why `businessDate` is part of the storefront cache key. Tag `integration`.
