package bd.mediwish.catalog;

import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import static bd.mediwish.catalog.CatalogVersionIT.version;
import java.net.http.HttpClient;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.sql.Connection;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import static bd.mediwish.testsupport.ApiAssertions.*;
import static org.assertj.core.api.Assertions.assertThat;

/** Real PostgreSQL-observed command overlap; no sleeps or assumed request scheduling. */
@Tag("integration")
@Tag("regression")
class ConcurrentProductImageIT {
    @Test void finalSlotRacingUploadsHaveOneWinnerAndNoLoserObject() throws Exception {
        try (var images=ProductImageTestApi.start(12)) {
            var api=images.catalog; var actor=api.actor("MODERATOR"); String product=product(api,actor);
            fill(images,actor,product,7); UUID one=UUID.randomUUID(),two=UUID.randomUUID(); byte[] png=ProductImageTestApi.png(2,2);
            var replies=raceUnderLock(api,product,
                    ()->images.upload(actor,product,one,png,"image/png","synthetic.png",Map.of()),
                    ()->images.upload(actor,product,two,png,"image/png","synthetic.png",Map.of()));
            assertThat(statuses(replies)).containsExactlyInAnyOrder(201,409);
            assertError(replies.stream().filter(r->r.statusCode()==409).findFirst().orElseThrow(),409,"IMAGE_LIMIT_REACHED");
            UUID loser=replies.get(0).statusCode()==409?one:two;
            assertThat(Files.exists(images.object(product,loser,"png"))).isFalse();
            assertThat(images.files()).isEqualTo(8); assertCount(api,product,8);
        }
    }

    @Test void sameIdRacesReplayBothWithoutSlotsAndAtTheLastSlot() throws Exception {
        try (var images=ProductImageTestApi.start(12)) {
            var api=images.catalog; var actor=api.actor("ADMIN"); byte[] png=ProductImageTestApi.png(2,2);
            for (int prior : new int[]{0,7}) {
                String product=product(api,actor); fill(images,actor,product,prior); UUID id=UUID.randomUUID();
                Callable<HttpResponse<String>> upload=()->images.upload(actor,product,id,png,"image/png","synthetic.png",Map.of("altText","Same intent"));
                var replies=raceUnderLock(api,product,upload,upload);
                assertThat(statuses(replies)).containsExactlyInAnyOrder(201,200);
                assertThat(json(replies.get(0))).isEqualTo(json(replies.get(1)));
                assertCount(api,product,prior+1);
                assertThat(Files.exists(images.object(product,id,"png"))).isTrue();
                assertThat(images.publicImage("GET",(String)json(replies.get(0)).get("url")).body()).isEqualTo(Files.readAllBytes(images.object(product,id,"png")));
            }
            assertThat(images.files()).isEqualTo(9);

            // One id with two different pictures at the last place: one is stored, the other conflicts.
            String product=product(api,actor); fill(images,actor,product,7); UUID id=UUID.randomUUID();
            byte[] other=ProductImageTestApi.png(3,2);
            var replies=raceUnderLock(api,product,
                    ()->images.upload(actor,product,id,png,"image/png","synthetic.png",Map.of()),
                    ()->images.upload(actor,product,id,other,"image/png","synthetic.png",Map.of()));
            assertThat(statuses(replies)).as("one id, two pictures").containsExactlyInAnyOrder(201,409);
            assertError(replies.stream().filter(r->r.statusCode()==409).findFirst().orElseThrow(),409,"ID_CONFLICT");
            assertCount(api,product,8);
            assertThat(images.files()).isEqualTo(17);
        }
    }

    @Test void staleAltAndReorderRacesHaveOneWinnerAndRemovePreservesContiguousOrder() throws Exception {
        try (var images=ProductImageTestApi.start(12)) {
            var api=images.catalog; var actor=api.actor("ADMIN"); String product=product(api,actor);
            var ids=fill(images,actor,product,3); String path=images.path(product);
            // Equal texts are the stricter case: this command has no "nothing changed" check, so one is still stale.
            for (int round=0;round<5;round++) {
                var body=Map.of("altText","Twin "+round,"version",round);
                long before=version(api.application());
                var alt=raceUnderLock(api,product,
                        ()->api.send("PUT",path+"/"+ids.getFirst(),actor,body),
                        ()->api.send("PUT",path+"/"+ids.getFirst(),actor,body));
                assertStale(alt);
                assertThat(version(api.application())).as("one version bump in round "+round).isEqualTo(before+1);
            }
            var a=List.of(ids.get(1),ids.get(0),ids.get(2)); var b=List.of(ids.get(2),ids.get(1),ids.get(0));
            var orders=raceUnderLock(api,product,
                    ()->api.send("PUT","/api/staff/products/"+product+"/image-order",actor,Map.of("imageIds",a,"expectedImageIds",ids)),
                    ()->api.send("PUT","/api/staff/products/"+product+"/image-order",actor,Map.of("imageIds",b,"expectedImageIds",ids)));
            assertStale(orders);
            var winning=json(orders.stream().filter(r->r.statusCode()==200).findFirst().orElseThrow());
            assertThat(json(api.send("GET",path,actor,null))).isEqualTo(winning);
            var current=api.database().query("SELECT id FROM product_images WHERE product_id = ? ORDER BY display_order",r->r.getObject(1,UUID.class),UUID.fromString(product));
            var reversed=current.reversed();
            var removal=raceUnderLock(api,product,
                    ()->api.send("DELETE",path+"/"+current.getFirst(),actor,null),
                    ()->api.send("PUT","/api/staff/products/"+product+"/image-order",actor,Map.of("imageIds",reversed,"expectedImageIds",current)));
            assertThat(removal.get(0).statusCode()).isEqualTo(204);
            assertThat(removal.get(1).statusCode()).isIn(200,409);
            if (removal.get(1).statusCode()==409) assertError(removal.get(1),409,"STALE_UPDATE");
            assertThat(api.database().query("SELECT display_order FROM product_images WHERE product_id = ? ORDER BY display_order",r->r.getInt(1),UUID.fromString(product))).containsExactly(0,1);
            assertCount(api,product,2);
        }
    }

    @Test void racingReplacementsOfOneImageLeaveOneNewImageInItsPosition() throws Exception {
        try (var images=ProductImageTestApi.start(12)) {
            var api=images.catalog; var actor=api.actor("ADMIN"); byte[] png=ProductImageTestApi.png(2,2);

            // Two different replacements of the second of two images: one wins its position.
            String product=product(api,actor); var ids=fill(images,actor,product,2);
            UUID one=UUID.randomUUID(),two=UUID.randomUUID(); UUID old=ids.get(1);
            var replaces=Map.of("replaces",old.toString());
            var replies=raceUnderLock(api,product,
                    ()->images.upload(actor,product,one,ProductImageTestApi.png(3,2),"image/png","synthetic.png",replaces),
                    ()->images.upload(actor,product,two,ProductImageTestApi.png(4,2),"image/png","synthetic.png",replaces));
            assertThat(statuses(replies)).as("different replacements").containsExactlyInAnyOrder(201,404);
            assertError(replies.stream().filter(r->r.statusCode()==404).findFirst().orElseThrow(),404,"NOT_FOUND");
            UUID winner=replies.get(0).statusCode()==201?one:two;
            assertImagesAndFiles(images,actor,product,List.of(ids.get(0),winner));
            assertRetired(images,actor,product,old,png);

            // The same replacement twice on a full Product: the second is a replay.
            String full=product(api,actor); var fullIds=fill(images,actor,full,8);
            UUID next=UUID.randomUUID(); UUID fourth=fullIds.get(3);
            Callable<HttpResponse<String>> upload=()->images.upload(actor,full,next,png,"image/png","synthetic.png",
                    Map.of("replaces",fourth.toString()));
            var equal=raceUnderLock(api,full,upload,upload);
            assertThat(statuses(equal)).as("equal replacements").containsExactlyInAnyOrder(201,200);
            assertThat(json(equal.get(0))).isEqualTo(json(equal.get(1)));
            var expected=new java.util.ArrayList<>(fullIds); expected.set(3,next);
            assertImagesAndFiles(images,actor,full,expected);
            assertRetired(images,actor,full,fourth,png);
        }
    }

    @Test void cancelledResponseAfterServerQueuesStillCommitsAndRetryReturnsReplay() throws Exception {
        try (var images=ProductImageTestApi.start(12); var client=HttpClient.newHttpClient()) {
            var api=images.catalog; var actor=api.actor("ADMIN"); String product=product(api,actor); UUID id=UUID.randomUUID();
            byte[] png=ProductImageTestApi.png(2,2);
            try (Connection blocker=api.database().connect()) {
                blocker.setAutoCommit(false); int pid=lock(blocker,product);
                var pending=client.sendAsync(images.uploadRequest(actor,product,id,png,"image/png","synthetic.png",Map.of("altText","Lost response")),HttpResponse.BodyHandlers.ofString());
                try { awaitBlocked(api,pid,1); assertThat(pending.cancel(true)).isTrue(); }
                finally { blocker.rollback(); }
            }
            // Observe the server commit, rather than racing an early retry into a fresh creation.
            long deadline=System.nanoTime()+Duration.ofSeconds(8).toNanos();
            while (api.database().single("SELECT count(*) FROM product_images WHERE id = ?",Long.class,id)==0 && System.nanoTime()<deadline) Thread.yield();
            assertCount(api,product,1);
            var replay=images.upload(actor,product,id,png,"image/png","synthetic.png",Map.of("altText","Lost response"));
            assertThat(replay.statusCode()).isEqualTo(200);
            var listed=json(api.send("GET",images.path(product),actor,null));
            assertThat(listed.get("images")).isEqualTo(List.of(json(replay)));
            assertThat(images.files()).isOne();
        }
    }

    @Test void restartAdoptsOnlyMatchingOrphanBytesWithoutOverwritingThem() throws Exception {
        try (var images=ProductImageTestApi.start(12)) {
            var api=images.catalog; var actor=api.actor("ADMIN"); String product=product(api,actor); UUID id=UUID.randomUUID();
            byte[] input=ProductImageTestApi.png(3,2);
            byte[] encoded=api.application().bean(ProductImageInspector.class).inspect(input,"image/png","synthetic.png").bytes();
            var object=images.object(product,id,"png"); Files.createDirectories(object.getParent()); Files.write(object,encoded);
            assertCount(api,product,0); api.application().restart();
            var adopted=images.upload(actor,product,id,input,"image/png","synthetic.png",Map.of());
            assertThat(adopted.statusCode()).isEqualTo(201); assertCount(api,product,1); assertThat(images.files()).isOne();
            assertThat(images.publicImage("GET",(String)json(adopted).get("url")).body()).isEqualTo(encoded);
            UUID conflicting=UUID.randomUUID(); var conflictObject=images.object(product,conflicting,"png"); Files.writeString(conflictObject,"PRIVATE_ORPHAN_BYTES");
            assertError(images.upload(actor,product,conflicting,input,"image/png","synthetic.png",Map.of()),409,"ID_CONFLICT");
            assertThat(Files.readString(conflictObject)).isEqualTo("PRIVATE_ORPHAN_BYTES"); assertCount(api,product,1);
            // A replacement follows the same rule: a different leftover object blocks it and nothing changes.
            var before=json(api.send("GET",images.path(product),actor,null));
            UUID replacement=UUID.randomUUID(); var planted=images.object(product,replacement,"png"); Files.writeString(planted,"PRIVATE_ORPHAN_BYTES");
            var replaces=Map.of("replaces",id.toString());
            assertError(images.upload(actor,product,replacement,input,"image/png","synthetic.png",replaces),409,"ID_CONFLICT");
            assertThat(json(api.send("GET",images.path(product),actor,null))).isEqualTo(before);
            assertThat(Files.readAllBytes(object)).isEqualTo(encoded); assertThat(Files.readString(planted)).isEqualTo("PRIVATE_ORPHAN_BYTES");
            assertThat(api.database().single("SELECT count(*) FROM retired_product_image_ids",Long.class)).isZero();
            // An equal leftover object is adopted: the old image is retired and the new one takes its position.
            Files.write(planted,encoded);
            var replaced=images.upload(actor,product,replacement,input,"image/png","synthetic.png",replaces);
            assertThat(replaced.statusCode()).isEqualTo(201); assertCount(api,product,1);
            assertThat(json(replaced).get("position")).isEqualTo(json(adopted).get("position"));
            assertThat(api.database().single("SELECT count(*) FROM retired_product_image_ids WHERE id=?",Long.class,id)).isOne();
        }
    }

    @Test void crossProductUploadsSerializeIdentityAndCannotReuseItAfterRetirement() throws Exception {
        try (var images=ProductImageTestApi.start(12); var client=HttpClient.newHttpClient()) {
            var api=images.catalog; var actor=api.actor("ADMIN");
            String a=product(api,actor), b=product(api,actor); UUID id=UUID.randomUUID();
            byte[] png=ProductImageTestApi.png(2,2);
            try (var paused=bd.mediwish.testsupport.TestApplication.start(
                    CatalogTestApi.applicationProperties(api.database().applicationProperties(),12),PausedStorage.class);
                    var executor=Executors.newFixedThreadPool(2)) {
                var gate=paused.bean(PutGate.class);
                var original=images.uploadRequest(actor,a,id,png,"image/png","synthetic.png",Map.of());
                var request=java.net.http.HttpRequest.newBuilder(paused.uri(images.path(a))).timeout(Duration.ofSeconds(15))
                        .POST(original.bodyPublisher().orElseThrow());
                original.headers().map().forEach((name,values)->values.forEach(value->request.header(name,value)));
                var pending=executor.submit(()->client.send(request.build(),HttpResponse.BodyHandlers.ofString()));
                java.util.concurrent.Future<HttpResponse<String>> competing=null;
                try {
                    assertThat(gate.entered.await(7,TimeUnit.SECONDS)).isTrue();
                    competing=executor.submit(()->images.upload(actor,b,id,png,"image/png","synthetic.png",Map.of()));
                    awaitBlocked(api,gate.pid,1);
                    assertThat(competing.isDone()).isFalse();
                } finally { gate.release.countDown(); }
                assertThat(pending.get(12,TimeUnit.SECONDS).statusCode()).isEqualTo(201);
                assertError(competing.get(12,TimeUnit.SECONDS),409,"ID_CONFLICT");
                assertThat(Files.exists(images.object(b,id,"png"))).isFalse();
                assertThat(api.send("DELETE",images.path(a)+"/"+id,actor,null).statusCode()).isEqualTo(204);
                assertError(images.upload(actor,b,id,png,"image/png","synthetic.png",Map.of()),409,"ID_CONFLICT");
                assertCount(api,a,0); assertCount(api,b,0);
                assertThat(images.files()).isZero();
                assertThat(images.publicImage("GET","/api/public/product-images/"+id+".png").statusCode()).isEqualTo(404);
            }
        }
    }

    static final class PutGate {
        final CountDownLatch entered=new CountDownLatch(1),release=new CountDownLatch(1);
        volatile int pid;
    }
    @org.springframework.boot.test.context.TestConfiguration(proxyBeanMethods=false)
    static class PausedStorage {
        @org.springframework.context.annotation.Bean PutGate putGate() { return new PutGate(); }
        @org.springframework.context.annotation.Bean static org.springframework.beans.factory.config.BeanPostProcessor pausedStorage(
                PutGate gate,org.springframework.jdbc.core.JdbcTemplate jdbc) {
            return new org.springframework.beans.factory.config.BeanPostProcessor() {
                @Override public Object postProcessAfterInitialization(Object bean,String name) {
                    if (!(bean instanceof bd.mediwish.storage.ObjectStorage delegate)) return bean;
                    return new bd.mediwish.storage.ObjectStorage() {
                        @Override public PutResult put(String key,byte[] bytes) {
                            gate.pid=jdbc.queryForObject("SELECT pg_backend_pid()",Integer.class);
                            gate.entered.countDown();
                            try {
                                if (!gate.release.await(10,TimeUnit.SECONDS)) throw new AssertionError("Storage gate timed out");
                            } catch (InterruptedException interrupted) {
                                Thread.currentThread().interrupt(); throw new AssertionError(interrupted);
                            }
                            return delegate.put(key,bytes);
                        }
                        @Override public java.util.Optional<StoredObject> get(String key) { return delegate.get(key); }
                        @Override public void delete(String key) { delegate.delete(key); }
                    };
                }
            };
        }
    }
    private static String product(CatalogTestApi api,CatalogTestApi.Actor actor) throws Exception {
        UUID category=UUID.fromString((String)api.category(actor,"Concurrency "+UUID.randomUUID()).get("id"));
        return (String)api.medicine(actor,category).get("id");
    }
    private static List<UUID> fill(ProductImageTestApi images,CatalogTestApi.Actor actor,String product,int count) throws Exception {
        var ids=new java.util.ArrayList<UUID>(); byte[] png=ProductImageTestApi.png(2,2);
        for (int i=0;i<count;i++) { UUID id=UUID.randomUUID(); ids.add(id); assertThat(images.upload(actor,product,id,png,"image/png","synthetic.png",Map.of()).statusCode()).isEqualTo(201); }
        return ids;
    }
    /** The list holds exactly these images in this order, and the Product's files are exactly theirs. */
    @SuppressWarnings("unchecked")
    private static void assertImagesAndFiles(ProductImageTestApi images,CatalogTestApi.Actor actor,String product,
            List<UUID> expected) throws Exception {
        var listed=(List<Map<String,Object>>)json(images.catalog.send("GET",images.path(product),actor,null)).get("images");
        assertThat(listed).extracting(image->image.get("id")).containsExactlyElementsOf(
                expected.stream().map(UUID::toString).toList());
        assertThat(listed).extracting(image->image.get("position")).containsExactlyElementsOf(
                java.util.stream.IntStream.range(0,expected.size()).boxed().toList());
        try (var files=Files.list(images.object(product,expected.getFirst(),"png").getParent())) {
            assertThat(files.map(file->file.getFileName().toString()).toList()).containsExactlyInAnyOrderElementsOf(
                    expected.stream().map(id->id+".png").toList());
        }
    }
    /** A replaced image has no public address any more and its id cannot be used again. */
    private static void assertRetired(ProductImageTestApi images,CatalogTestApi.Actor actor,String product,UUID old,
            byte[] png) throws Exception {
        assertThat(images.publicImage("GET","/api/public/product-images/"+old+".png").statusCode()).isEqualTo(404);
        assertError(images.upload(actor,product,old,png,"image/png","synthetic.png",Map.of()),409,"ID_CONFLICT");
    }
    private static List<Integer> statuses(List<HttpResponse<String>> replies) { return replies.stream().map(HttpResponse::statusCode).toList(); }
    private static void assertStale(List<HttpResponse<String>> replies) {
        assertThat(statuses(replies)).containsExactlyInAnyOrder(200,409);
        assertError(replies.stream().filter(r->r.statusCode()==409).findFirst().orElseThrow(),409,"STALE_UPDATE");
    }
    private static void assertCount(CatalogTestApi api,String product,int count) throws Exception {
        assertThat(api.database().single("SELECT count(*) FROM product_images WHERE product_id = ?",Long.class,UUID.fromString(product))).isEqualTo(count);
    }
    private static List<HttpResponse<String>> raceUnderLock(CatalogTestApi api,String product,Callable<HttpResponse<String>> first,Callable<HttpResponse<String>> second) throws Exception {
        try (Connection blocker=api.database().connect(); var executor=Executors.newFixedThreadPool(2)) {
            blocker.setAutoCommit(false); int pid=lock(blocker,product); var gate=new CountDownLatch(1);
            var one=executor.submit(()->{gate.await(); return first.call();}); var two=executor.submit(()->{gate.await(); return second.call();});
            try { gate.countDown(); awaitBlocked(api,pid,2); } finally { blocker.rollback(); }
            return List.of(one.get(12,TimeUnit.SECONDS),two.get(12,TimeUnit.SECONDS));
        }
    }
    private static int lock(Connection connection,String product) throws Exception {
        try (var statement=connection.prepareStatement("SELECT 1 FROM products WHERE id = ? FOR UPDATE")) { statement.setObject(1,UUID.fromString(product)); statement.execute(); }
        try (var statement=connection.createStatement(); var result=statement.executeQuery("SELECT pg_backend_pid()")) { result.next(); return result.getInt(1); }
    }
    private static void awaitBlocked(CatalogTestApi api,int pid,int expected) throws Exception {
        long deadline=System.nanoTime()+Duration.ofSeconds(7).toNanos();
        do {
            Long blocked=api.database().single("WITH RECURSIVE blocked_requests(pid) AS (SELECT ?::integer UNION "
                    +"SELECT activity.pid FROM pg_stat_activity activity JOIN blocked_requests blocker ON blocker.pid = ANY(pg_blocking_pids(activity.pid)) "
                    +"WHERE activity.datname = current_database() AND activity.usename = current_user AND activity.wait_event_type = 'Lock') "
                    +"SELECT count(*) FROM blocked_requests WHERE pid <> ?",Long.class,pid,pid);
            if (blocked==expected) return; Thread.yield();
        } while (System.nanoTime()<deadline);
        throw new AssertionError("Expected "+expected+" image requests in the controlled PostgreSQL lock queue");
    }
}
