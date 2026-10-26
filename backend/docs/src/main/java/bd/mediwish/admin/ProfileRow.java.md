# ProfileRow.java

Internal scalar profile query projection. It joins the current role and optional staged mobile without hydrating User or its password hash. All values and profileVersion come from one statement; saved addresses are read separately. Types match their persisted User fields.
