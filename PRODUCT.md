# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Five roles with equal priority: merchant (التاجر), merchant staff (الموظف), delivery agent (المندوب), admin (الأدمن), and customer (الزبون). Used on mobile and desktop about equally. Arabic RTL, Iraqi dialect. Many users are small merchants with little technical experience, often on cheap phones and in bright light.

## Product Purpose

تاجرلي is a web platform where a merchant (or restaurant) opens an online store and manages store, accounts, and shipping from one dashboard. Merchants get order notifications through the website (not a native app). Success: a small Iraqi merchant opens a store in minutes and receives orders.

## Positioning

- Near-free to the merchant (wording is "شبه مجاني"; there is no free domain and no free delivery, and no "بدون اشتراك شهري" claim)
- Store, accounts, and shipping in one dashboard
- Built for the Iraqi market: cash on delivery, governorates, delivery agents

## Operating Context

Single-page HTML/CSS/vanilla JS app (index.html, styles.css, js/*.js) with Firebase. Public pages: privacy, terms, returns. Surfaces: landing/login/join, general market, restaurants, merchant store, merchant dashboard, admin dashboard, delivery agent dashboard, checkout.

## Capabilities and Constraints

- Stack stays: plain HTML/CSS/JS + Firebase (Firestore, Auth, Cloud Functions). No framework migration.
- Arabic RTL with three language dictionaries via t(key).
- Business model (finalized): 750 IQD commission per item sold to merchant; 250 IQD service fee per invoice to customer; fast-delivery fee 1500-5000 IQD by location paid by customer; 10% cut of the agent's earnings per order.

## Product Principles

1. Iraqi by design, not only by dialect.
2. The merchant understands the offer in five seconds.
3. Mobile and desktop are equals.
4. Readable in sunlight on cheap screens.
5. Never claim what the product does not do.

## Open Decisions

- Visual identity: decided — "Intaglio" security-print green (see DESIGN.md). Market, restaurants pages not yet restyled; merchant store themes stay the merchant's choice.
- No testimonials, customer counts, or benchmarks exist; do not invent any.
