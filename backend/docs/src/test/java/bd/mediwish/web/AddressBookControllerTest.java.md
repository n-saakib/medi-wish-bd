# web/AddressBookControllerTest.java

Exercises strict exact JSON keys/types (a numeric mobile included), canonical ids (a JSON `null` id is refused), edit/delete version parsing (non-integer spellings of zero refused on edit, the largest long accepted; at most 18 digits on delete), edit bodies with a wrong key set, non-JSON refusal, owner derivation, exact response item keys and create/replay HTTP status through production MVC advice.
