package bd.mediwish.order;

import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.http.MediaType;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

import java.util.UUID;

/**
 * Ticket 34 staff routes (Admin and Moderator, authorized in {@code SecurityConfiguration}): the Order queue, one
 * Order's details and its confirmation; Ticket 37 adds the Review queue filter and the approve and reject commands;
 * Ticket 40 adds the {@code READY_FOR_DELIVERY} filter, the ready and assignment commands and the delivery-people read;
 * Ticket 41 the {@code FAILED_DELIVERY} filter and the retry, returned and failed-attempt commands (D4, OD3, OD4);
 * Ticket 42 the Cash to record filter and the COD collection record and void commands (OD1, OD6, OD9).
 * Ticket 52 the failed customer messages filter; Ticket 38 the support cancellation command (D4); Ticket 39 the
 * support-agreed revision command (D1). Ticket 35 the Refunds filter and the refund review command (A3, A5); Ticket 36
 * the Refunds to send filter and the Refund record command (A1). Ticket 43 the Cancellation Request and coordination
 * note commands for an Order after dispatch (D1, D19).
 * The Order is named only by its UUID, never by Tracking Number; the actor of every command is the principal.
 */
@RestController
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
class StaffOrderController {
    private final StaffOrderService orders;

    StaffOrderController(StaffOrderService orders) {
        this.orders = orders;
    }

    @GetMapping("/api/staff/orders")
    StaffOrderViews.QueuePage queue(@RequestParam MultiValueMap<String, String> query) {
        var request = StaffOrderRequests.queue(query);
        return orders.queue(request.status(), request.reviewPending(), request.collectionDue(), request.failedMessages(),
                request.refund(), request.page());
    }

    /** Ticket 35: the actor decides A7 {@code ownOrder}. */
    @GetMapping("/api/staff/orders/{orderId}")
    StaffOrderViews.OrderDetail order(@AuthenticationPrincipal(expression = "userId") UUID actorId,
                                      @PathVariable String orderId) {
        return orders.detail(StaffOrderRequests.orderId(orderId), actorId);
    }

    @PostMapping(value = "/api/staff/orders/{orderId}/confirm", consumes = MediaType.APPLICATION_JSON_VALUE)
    StaffOrderViews.OrderDetail confirm(@AuthenticationPrincipal(expression = "userId") UUID actorId,
                                        @PathVariable String orderId, @RequestBody JsonNode body) {
        UUID id = StaffOrderRequests.orderId(orderId);
        return orders.confirm(id, StaffOrderRequests.confirmVersion(body), actorId);
    }

    @PostMapping(value = "/api/staff/orders/{orderId}/approve", consumes = MediaType.APPLICATION_JSON_VALUE)
    StaffOrderViews.OrderDetail approve(@AuthenticationPrincipal(expression = "userId") UUID actorId,
                                        @PathVariable String orderId, @RequestBody JsonNode body) {
        UUID id = StaffOrderRequests.orderId(orderId);
        return orders.approve(id, StaffOrderRequests.approveVersion(body), actorId);
    }

    @PostMapping(value = "/api/staff/orders/{orderId}/reject", consumes = MediaType.APPLICATION_JSON_VALUE)
    StaffOrderViews.OrderDetail reject(@AuthenticationPrincipal(expression = "userId") UUID actorId,
                                       @PathVariable String orderId, @RequestBody JsonNode body) {
        UUID id = StaffOrderRequests.orderId(orderId);
        var request = StaffOrderRequests.reject(body);
        return orders.reject(id, request.version(), request.reason(), actorId);
    }

    @PostMapping(value = "/api/staff/orders/{orderId}/cancel", consumes = MediaType.APPLICATION_JSON_VALUE)
    StaffOrderViews.OrderDetail cancel(@AuthenticationPrincipal(expression = "userId") UUID actorId,
                                       @PathVariable String orderId, @RequestBody JsonNode body) {
        UUID id = StaffOrderRequests.orderId(orderId);
        var request = StaffOrderRequests.cancel(body);
        return orders.cancel(id, request.version(), request.reason(), actorId);
    }

    @PostMapping(value = "/api/staff/orders/{orderId}/revise", consumes = MediaType.APPLICATION_JSON_VALUE)
    StaffOrderViews.OrderDetail revise(@AuthenticationPrincipal(expression = "userId") UUID actorId,
                                       @PathVariable String orderId, @RequestBody JsonNode body) {
        UUID id = StaffOrderRequests.orderId(orderId);
        return orders.revise(id, StaffOrderRequests.revise(body), actorId);
    }

    @PostMapping(value = "/api/staff/orders/{orderId}/cancellation-request",
            consumes = MediaType.APPLICATION_JSON_VALUE)
    StaffOrderViews.OrderDetail requestCancellation(@AuthenticationPrincipal(expression = "userId") UUID actorId,
                                                    @PathVariable String orderId, @RequestBody JsonNode body) {
        UUID id = StaffOrderRequests.orderId(orderId);
        return orders.recordCancellationRequest(id, StaffOrderRequests.requestCancellation(body), actorId);
    }

    @PostMapping(value = "/api/staff/orders/{orderId}/cancellation-request/notes",
            consumes = MediaType.APPLICATION_JSON_VALUE)
    StaffOrderViews.OrderDetail coordinationNote(@AuthenticationPrincipal(expression = "userId") UUID actorId,
                                                 @PathVariable String orderId, @RequestBody JsonNode body) {
        UUID id = StaffOrderRequests.orderId(orderId);
        return orders.addCoordinationNote(id, StaffOrderRequests.coordinationNote(body), actorId);
    }

    @GetMapping("/api/staff/delivery-people")
    StaffOrderViews.DeliveryPeople deliveryPeople() {
        return orders.deliveryPeople();
    }

    @PostMapping(value = "/api/staff/orders/{orderId}/ready", consumes = MediaType.APPLICATION_JSON_VALUE)
    StaffOrderViews.OrderDetail ready(@AuthenticationPrincipal(expression = "userId") UUID actorId,
                                      @PathVariable String orderId, @RequestBody JsonNode body) {
        UUID id = StaffOrderRequests.orderId(orderId);
        var request = StaffOrderRequests.dispatch(body);
        return orders.ready(id, request.version(), request.deliveryPersonId(), actorId);
    }

    @PostMapping(value = "/api/staff/orders/{orderId}/assignment", consumes = MediaType.APPLICATION_JSON_VALUE)
    StaffOrderViews.OrderDetail assignment(@AuthenticationPrincipal(expression = "userId") UUID actorId,
                                           @PathVariable String orderId, @RequestBody JsonNode body) {
        UUID id = StaffOrderRequests.orderId(orderId);
        var request = StaffOrderRequests.dispatch(body);
        return orders.reassign(id, request.version(), request.deliveryPersonId(), actorId);
    }

    @PostMapping(value = "/api/staff/orders/{orderId}/retry", consumes = MediaType.APPLICATION_JSON_VALUE)
    StaffOrderViews.OrderDetail retry(@AuthenticationPrincipal(expression = "userId") UUID actorId,
                                      @PathVariable String orderId, @RequestBody JsonNode body) {
        UUID id = StaffOrderRequests.orderId(orderId);
        var request = StaffOrderRequests.dispatch(body);
        return orders.retry(id, request.version(), request.deliveryPersonId(), actorId);
    }

    @PostMapping(value = "/api/staff/orders/{orderId}/returned", consumes = MediaType.APPLICATION_JSON_VALUE)
    StaffOrderViews.OrderDetail returned(@AuthenticationPrincipal(expression = "userId") UUID actorId,
                                         @PathVariable String orderId, @RequestBody JsonNode body) {
        UUID id = StaffOrderRequests.orderId(orderId);
        return orders.returned(id, StaffOrderRequests.returnedVersion(body), actorId);
    }

    @PostMapping(value = "/api/staff/orders/{orderId}/failed", consumes = MediaType.APPLICATION_JSON_VALUE)
    StaffOrderViews.OrderDetail failed(@AuthenticationPrincipal(expression = "userId") UUID actorId,
                                       @PathVariable String orderId, @RequestBody JsonNode body) {
        UUID id = StaffOrderRequests.orderId(orderId);
        var request = StaffOrderRequests.failed(body);
        return orders.recordFailed(id, request.version(), request.note(), actorId);
    }

    @PostMapping(value = "/api/staff/orders/{orderId}/collection", consumes = MediaType.APPLICATION_JSON_VALUE)
    StaffOrderViews.OrderDetail recordCollection(@AuthenticationPrincipal(expression = "userId") UUID actorId,
                                                 @PathVariable String orderId, @RequestBody JsonNode body) {
        UUID id = StaffOrderRequests.orderId(orderId);
        var request = StaffOrderRequests.collection(body);
        return orders.recordCollection(id, request.version(), request.amount(), request.collectedAt(), request.note(),
                actorId);
    }

    @PostMapping(value = "/api/staff/orders/{orderId}/collection/void", consumes = MediaType.APPLICATION_JSON_VALUE)
    StaffOrderViews.OrderDetail voidCollection(@AuthenticationPrincipal(expression = "userId") UUID actorId,
                                               @PathVariable String orderId, @RequestBody JsonNode body) {
        UUID id = StaffOrderRequests.orderId(orderId);
        var request = StaffOrderRequests.voidCollection(body);
        return orders.voidCollection(id, request.version(), request.reason(), actorId);
    }

    /** Ticket 35 A3, A4: approve or reject the Order's one pending refund request. */
    @PostMapping(value = "/api/staff/orders/{orderId}/refund/review", consumes = MediaType.APPLICATION_JSON_VALUE)
    StaffOrderViews.OrderDetail reviewRefund(@AuthenticationPrincipal(expression = "userId") UUID actorId,
                                             @PathVariable String orderId, @RequestBody JsonNode body) {
        UUID id = StaffOrderRequests.orderId(orderId);
        return orders.reviewRefund(id, StaffOrderRequests.refundReview(body), actorId);
    }

    /** Ticket 36 A1, A2: records the manually completed Refund of the Order's one approved request. */
    @PostMapping(value = "/api/staff/orders/{orderId}/refund/record", consumes = MediaType.APPLICATION_JSON_VALUE)
    StaffOrderViews.OrderDetail recordRefund(@AuthenticationPrincipal(expression = "userId") UUID actorId,
                                             @PathVariable String orderId, @RequestBody JsonNode body) {
        UUID id = StaffOrderRequests.orderId(orderId);
        return orders.recordRefund(id, StaffOrderRequests.refundRecord(body), actorId);
    }
}
