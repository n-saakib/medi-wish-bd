FROM eclipse-temurin:25.0.5.1_2-jre@sha256:daac5882d913911e9e6a8636545b89fa774963a97a2f18f57825d288246ff15a
WORKDIR /app
ARG BACKEND_JAR
COPY --chown=10001:10001 ${BACKEND_JAR} /app/app.jar
# The server has no Git access: the files of this version travel in the image (see docker/hosted.sh).
COPY docker/compose.hosted.yaml docker/Caddyfile docker/hosted.env.example docker/postgres-init.sh docker/hosted.sh frontend/tools/hosted-journey.ts /app/hosted/
USER 10001:10001
EXPOSE 8080
ENTRYPOINT ["java", "-jar", "/app/app.jar"]
