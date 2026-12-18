# Treatwell an der Rezeption

Treatwell bleibt eine externe Buchung. SalonFlow übernimmt sie nur über die PostgreSQL-Terminengine.

1. Treatwell-Mail oder Text öffnen.
2. Im Kalender `T` drücken oder **Treatwell eintragen** wählen.
3. Den Text einfügen und speichern. Freie Zeiten werden sofort gebucht (`source = treatwell`).
4. Ist die Mitarbeiterin schon belegt, erscheint das rote Band **Treatwell-Konflikt sofort prüfen!** Der Termin wird nicht verworfen.
5. Die Rezeption ruft an, verschiebt in Treatwell oder markiert den Konflikt als kontaktiert.

Webhook: `POST /api/integrations/treatwell/inbound` with header `x-treatwell-secret` when `TREATWELL_WEBHOOK_SECRET` is set. Live mail forwarding stays off until that secret and the mailbox route exist.
