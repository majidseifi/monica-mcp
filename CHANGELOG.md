# Changelog

## Unreleased

- Fixed: dates followed UTC, not your timezone. In Toronto after 7pm, "today" (the date a new call, activity, conversation or life event gets when none is given) was already tomorrow, and a note or journal entry written that evening showed tomorrow's date. Set `TZ` to your timezone (`TZ=America/Toronto`); without it, the server keeps UTC.
- `monica_journal` create and update no longer take a `date`: Monica's API ignores it and dates an entry the moment it's written, so the tool reported a date it never set.
- Pets: `monica_contact_info` kind `pet` lists, adds, updates and removes a contact's pets, by type (dog, cat, bird…) and name.
- Life events: `monica_contact_info` kind `life_event` (new job, moved, marriage, new child… 43 types), dated to the day, month or year. Monica 4's API can't list life event types, so they are matched to the ids Monica gives the first account on an install; on another account Monica refuses them (404).
- Food preferences: `food_preferences` on `monica_contacts` create and update.
- Emotions: `emotions` on `monica_activities` create and update, by name (joy, relief, nervousness…), and shown when reading an activity.
- `monica_contacts get` includes pets and life events by default.
- Calls: `who_called` (me or them) and `emotions`, kept when an update leaves them out.
- Conversations: `update` (channel, date), `update_message` and `delete_message`.
- Gifts: `for` (who it's for, when not the contact themselves) and `photo` (a photo uploaded with `monica_media`).
- Contacts: `avatar` on update sets the profile picture from a photo uploaded with `monica_media`, or back to default, gravatar or adorable; `get` shows which one is in use.
- Relationships: `new_person` adds someone who isn't a contact of their own (a friend's child), kept by Monica as a partial contact; removing the relationship removes them.
- Fixed: relationships were described backwards. `contact=Alice, type=parent, other=Bob` makes Bob Alice's parent, as Monica shows it on Alice's page; the tool said the opposite, so a parent was filed as a child. Results now spell it out ("Bob is Alice's parent").
- Fixed: asking for a relationship type by its reverse name (child, grandchild, nephew…) found the opposite type (parent, grandparent, uncle…); types now match by their own name only.
- Fixed: a gift's value was never saved: Monica reads `amount`, not `value`.
- Fixed: a contact name that matched nobody exactly could land on someone else: Monica's search matches any part of a name, so "Mila Testman" found Zed Testman. A near match must now carry every word asked for.
- A gift's `for` is looked up among the contact's relatives first, so it finds people known only through the contact.
- HTTP: after the server restarts, a client still sending its old session id gets answers instead of a 404 "Session not found". The spec has clients start a new session on 404, but some (n8n's agents) never do, and stayed broken until they were restarted.
- Fixed: updating a contact dropped their yearly birthday reminder (Monica rebuilds the birthday on every update). A birthdate now keeps its reminder unless `birthday_reminder: false`.
- Fixed: an update that only changes job, company, food preferences or how you met no longer rewrites the profile, which cleared fields Monica's API doesn't return (a middle name).

## 2.1.1

- `monica_contacts list` sorted by name (the default) failed: Monica's API can't sort contacts by name. The server now sorts them itself.

## 2.1.0

- `MONICA_API_TOKEN_FILE`: read the Monica API token from a file instead of `MONICA_API_TOKEN`, for example one written by a setup container. The file is read again when it changes, so a token can be replaced without restarting the server.

## 2.0.0

A rewrite: fewer, clearer tools, and checked against a real Monica 4.1.2.

**Tools.** 21 tools become 14, each with an `action`. The [README](README.md#upgrading-from-1x) maps the old names to the new.
- Contacts, relationship types, activity types, contact field types, genders and countries are referred to by name or id. An ambiguous contact name is refused with the candidates and their ids.
- Invalid input is refused before reaching Monica, with what's allowed.
- Deleting anything needs `confirm: true`.
- Updates keep every field that isn't given: Monica's update API clears fields left out (a contact's birthdate, for one), so the server sends the current values with the change.
- Contact updates also cover `job`, `company` and how they met: the story, who introduced them, when they first met and an optional yearly reminder (`how_you_met`, `met_through`, `first_met`, `first_met_reminder`), building on [#5](https://github.com/Jacob-Stokes/monica-mcp/pull/5) by @Mihai-P.
- `monica_reminders` lists reminders by when they next come round, including repeating ones.
- New: `monica_journal`.
- Removed: groups, which Monica 4's API doesn't have, and the two resources, whose content `monica_contacts get` returns.

**Monica's quirks handled:**
- Rate limits: names already resolved are remembered, and on HTTP 429 the server waits for Monica's `Retry-After` and retries.
- Paginated reference lists, such as the 27 relationship types, are read in full.
- Lists Monica can only sort by creation (activities, calls, conversations) are ordered by date.
- Reminders and tasks of deleted contacts, which Monica keeps, are left out of lists, and deleting a contact removes its reminders and tasks first.

**Running it:**
- stdio, as before, or Streamable HTTP with a bearer token and optional OAuth 2.1 (`MCP_TRANSPORT=http`).
- A Docker image.
- `npx -y github:Jacob-Stokes/monica-mcp`.
- Configuration is unchanged (`MONICA_BASE_URL`, `MONICA_API_TOKEN`, `MONICA_TOKEN_TYPE`, `MONICA_USER_TOKEN`).

**Quality:**
- Unit tests and an HTTP transport test.
- An end-to-end test of every tool against a fresh Monica 4.1.2 in CI.
- An MIT LICENSE file.

## 0.1.0

The first version.
