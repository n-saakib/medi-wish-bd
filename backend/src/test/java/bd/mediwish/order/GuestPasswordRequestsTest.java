package bd.mediwish.order;

import bd.mediwish.auth.InvalidRequestException;
import bd.mediwish.order.GuestPasswordRequests.Method;
import bd.mediwish.order.GuestPasswordRequests.Outcome;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

import java.util.EnumSet;
import java.util.UUID;
import java.util.function.Consumer;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Ticket 45 U1: the regeneration command body (plan D2): exact keys, bounded values, sorted methods. */
class GuestPasswordRequestsTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final String ID = "0b7d4c1e-2f3a-4b5c-8d9e-0f1a2b3c4d5e";

    // U1: a valid body
    @Test
    void aValidBodyParsesWithSortedMethodsAndAStrippedNote() {
        var command = GuestPasswordRequests.regenerate(body(b -> { }));
        assertThat(command.commandId()).isEqualTo(UUID.fromString(ID));
        assertThat(command.credentialVersion()).isEqualTo(1);
        assertThat(command.methods()).containsExactly(Method.ADDRESS, Method.PRODUCTS);
        assertThat(command.outcome()).isEqualTo(Outcome.VERIFIED);
        assertThat(command.note()).isEqualTo("Lost password.\nCaller confirmed the address.");
        assertThat(GuestPasswordRequests.methods(command.methods())).isEqualTo("ADDRESS,PRODUCTS");
        assertThat(GuestPasswordRequests.methods(EnumSet.allOf(Method.class)))
                .isEqualTo("ADDRESS,CALLBACK,OTHER,PRODUCTS");

        var upper = GuestPasswordRequests.regenerate(body(b -> b.put("commandId", ID.toUpperCase())));
        assertThat(upper.commandId()).as("an upper-case id is the same command").isEqualTo(UUID.fromString(ID));
        var notVerified = GuestPasswordRequests.regenerate(body(b -> {
            b.put("outcome", "NOT_VERIFIED");
            b.put("credentialVersion", Integer.MAX_VALUE);
            b.putArray("methods").add("OTHER");
        }));
        assertThat(notVerified.outcome()).isEqualTo(Outcome.NOT_VERIFIED);
        assertThat(notVerified.credentialVersion()).isEqualTo(Integer.MAX_VALUE);
        assertThat(GuestPasswordRequests.regenerate(body(b -> b.put("note", "x".repeat(500)))).note()).hasSize(500);
    }

    // U1: every other shape is 400
    @Test
    void everyOtherShapeIsRefused() {
        refused(b -> b.remove("commandId"));
        refused(b -> b.remove("credentialVersion"));
        refused(b -> b.remove("methods"));
        refused(b -> b.remove("outcome"));
        refused(b -> b.remove("note"));
        refused(b -> b.put("password", "Q7NB-3XKF-8MPA"));
        refused(b -> b.put("orderId", ID));
        refused(b -> b.put("commandId", "not-a-uuid"));
        refused(b -> b.put("commandId", "0b7d4c1e2f3a4b5c8d9e0f1a2b3c4d5e"));
        refused(b -> b.put("commandId", 7));
        refused(b -> b.putNull("commandId"));
        refused(b -> b.put("credentialVersion", 0));
        refused(b -> b.put("credentialVersion", -1));
        refused(b -> b.put("credentialVersion", 1.5));
        refused(b -> b.put("credentialVersion", "1"));
        refused(b -> b.put("credentialVersion", 1L << 31));
        refused(b -> b.putArray("methods"));
        refused(b -> b.putArray("methods").add("ADDRESS").add("ADDRESS"));
        refused(b -> b.putArray("methods").add("ADDRESS").add("CALLBACK").add("OTHER").add("PRODUCTS").add("ID"));
        refused(b -> b.putArray("methods").add("PASSPORT"));
        refused(b -> b.putArray("methods").add("address"));
        refused(b -> b.putArray("methods").add(1));
        refused(b -> b.put("methods", "ADDRESS"));
        refused(b -> b.put("outcome", "verified"));
        refused(b -> b.put("outcome", "MAYBE"));
        refused(b -> b.put("outcome", true));
        refused(b -> b.put("note", ""));
        refused(b -> b.put("note", "   \n "));
        refused(b -> b.put("note", "x".repeat(501)));
        refused(b -> b.put("note", "tab\there"));
        refused(b -> b.put("note", "bell\u0007"));
        refused(b -> b.put("note", 5));
        refused(b -> b.putNull("note"));
        assertThatThrownBy(() -> GuestPasswordRequests.regenerate(null)).isInstanceOf(InvalidRequestException.class);
        assertThatThrownBy(() -> GuestPasswordRequests.regenerate(JSON.readTree("[]")))
                .isInstanceOf(InvalidRequestException.class);
        assertThatThrownBy(() -> GuestPasswordRequests.regenerate(JSON.readTree("null")))
                .isInstanceOf(InvalidRequestException.class);
    }

    // U1, D14: the command's text form never carries the note
    @Test
    void theCommandsTextFormOmitsTheNote() {
        var command = GuestPasswordRequests.regenerate(body(b -> b.put("note", "secret-note-text")));
        assertThat(command.toString()).doesNotContain("secret-note-text").contains(ID);
    }

    private static void refused(Consumer<ObjectNode> change) {
        JsonNode body = body(change);
        assertThatThrownBy(() -> GuestPasswordRequests.regenerate(body)).as("refused shape")
                .isInstanceOf(InvalidRequestException.class);
    }

    private static ObjectNode body(Consumer<ObjectNode> change) {
        ObjectNode body = JSON.createObjectNode();
        body.put("commandId", ID);
        body.put("credentialVersion", 1);
        body.putArray("methods").add("PRODUCTS").add("ADDRESS");
        body.put("outcome", "VERIFIED");
        body.put("note", "  Lost password.\nCaller confirmed the address.  ");
        change.accept(body);
        return body;
    }
}
