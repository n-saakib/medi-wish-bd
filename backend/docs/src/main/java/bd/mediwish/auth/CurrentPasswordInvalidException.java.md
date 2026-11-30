# `CurrentPasswordInvalidException.java`

Source: [CurrentPasswordInvalidException.java](../../../../../../../src/main/java/bd/mediwish/auth/CurrentPasswordInvalidException.java)

Public bounded signal for a missing, blank or incorrect current password when a profile update changes the email or mobile. It stores no supplied password or contact value. ProfileService keeps the counter/audit writes through noRollbackFor; the shared web adapter maps it to `400 CURRENT_PASSWORD_INVALID`.
