# Share order records across checkout routes

WhatsApp checkout and gateway checkout use one order system, with payment tracked separately from order status. The WhatsApp route saves a request before opening the conversation; retailer acceptance checks availability and commits stock, and the retailer records externally received payment manually. Gateway payments update the payment state of the same kind of order record. This preserves shared stock and fulfillment management without requiring payment-gateway onboarding or treating WhatsApp conversations as the authoritative order record.
