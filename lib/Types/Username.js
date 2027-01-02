/**
 * Codes WhatsApp sends when a username or username-key request fails.
 * They arrive on the thrown `Boom` as `output.statusCode`.
 */
export var UsernameErrorCode;
(function (UsernameErrorCode) {
    /** Someone else has the username, or it isn't allowed. */
    UsernameErrorCode[UsernameErrorCode["NOT_AVAILABLE"] = 40601] = "NOT_AVAILABLE";
    /** You changed your username too often. */
    UsernameErrorCode[UsernameErrorCode["SET_OVER_LIMIT"] = 40602] = "SET_OVER_LIMIT";
    /** You can't change your username right now. */
    UsernameErrorCode[UsernameErrorCode["CHANGE_BLOCKED"] = 40603] = "CHANGE_BLOCKED";
    /** You tried too many username keys. */
    UsernameErrorCode[UsernameErrorCode["KEY_REQUESTOR_RATE_LIMITED"] = 42901] = "KEY_REQUESTOR_RATE_LIMITED";
    /** People tried too many keys for this username. */
    UsernameErrorCode[UsernameErrorCode["KEY_REQUESTEE_RATE_LIMITED"] = 42902] = "KEY_REQUESTEE_RATE_LIMITED";
})(UsernameErrorCode || (UsernameErrorCode = {}));
