package bd.mediwish.catalog;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Arrays;
import java.util.concurrent.TimeUnit;
import static org.assertj.core.api.Assertions.*;

class ProductImageInspectorTest {
    static byte[] fixture(String format,int width,int height) throws IOException {
        var output=new ByteArrayOutputStream();
        var image=new BufferedImage(width,height,"png".equals(format)?BufferedImage.TYPE_INT_ARGB:BufferedImage.TYPE_INT_RGB);
        image.setRGB(0,0,0xff4488cc); ImageIO.write(image,format,output); image.flush(); return output.toByteArray();
    }
    @Test void pixelsAreReencodedAndHiddenDataIsDiscarded() throws Exception {
        byte[] original=fixture("png",4,3);
        var output=new ByteArrayOutputStream(); output.write(original); output.write("Synthetic trailing payload".getBytes(StandardCharsets.UTF_8));
        var image=new ProductImageInspector().inspect(output.toByteArray(),"image/png","front.png");
        assertThat(image.width()).isEqualTo(4); assertThat(image.height()).isEqualTo(3);
        assertThat(image.bytes()).isEqualTo(original); assertThat(image.sha256()).matches("[0-9a-f]{64}");

        byte[] photo=fixture("jpg",4,3); var tagged=new ByteArrayOutputStream(); tagged.write(photo,0,2);
        byte[] metadata="Exif\u0000\u0000Synthetic".getBytes(StandardCharsets.US_ASCII);
        tagged.write(new byte[]{(byte)0xff,(byte)0xe1,0,(byte)(metadata.length+2)}); tagged.write(metadata); tagged.write(photo,2,photo.length-2);
        tagged.write("Synthetic trailing payload".getBytes(StandardCharsets.UTF_8));
        var jpeg=new ProductImageInspector().inspect(tagged.toByteArray(),"image/jpeg","front.jpg");
        assertThat(new String(jpeg.bytes(),StandardCharsets.ISO_8859_1)).doesNotContain("Exif","Synthetic trailing payload");

        var colours=new BufferedImage(2,2,BufferedImage.TYPE_INT_ARGB);
        int[] pixels={0xff4488cc,0x804488cc,0x01ffffff,0x00000000}; colours.setRGB(0,0,2,2,pixels,0,2);
        var rgba=new ByteArrayOutputStream(); ImageIO.write(colours,"png",rgba);
        var decoded=ImageIO.read(new ByteArrayInputStream(new ProductImageInspector().inspect(rgba.toByteArray(),"image/png","front.png").bytes()));
        assertThat(decoded.getRGB(0,0,2,2,null,0,2)).containsExactly(pixels);
    }
    @ParameterizedTest @ValueSource(strings={"png","jpg"})
    void encodingIsDeterministicAcrossProcessesOnTheSameRuntime(String format) throws Exception {
        byte[] bytes=fixture(format,4,3); String type=format.equals("png")?"image/png":"image/jpeg";
        var inspector=new ProductImageInspector();
        var first=inspector.inspect(bytes,type,"front."+format);
        assertThat(inspector.inspect(bytes,type,"front."+format).sha256()).isEqualTo(first.sha256());
        var process=new ProcessBuilder(ProcessHandle.current().info().command().orElseThrow(),"-cp",System.getProperty("java.class.path"),EncoderProbe.class.getName(),format).redirectError(ProcessBuilder.Redirect.INHERIT).start();
        assertThat(process.waitFor(30,TimeUnit.SECONDS)).isTrue();
        assertThat(process.exitValue()).isZero(); assertThat(new String(process.getInputStream().readAllBytes(),StandardCharsets.UTF_8).trim()).isEqualTo(first.sha256());
    }
    public static class EncoderProbe {
        public static void main(String[] args) throws Exception {
            String format=args[0];
            System.out.println(new ProductImageInspector().inspect(fixture(format,4,3),format.equals("png")?"image/png":"image/jpeg","front."+format).sha256());
        }
    }
    @Test void mismatchedAndExecutableAndTruncatedBodiesAreRejected() throws Exception {
        var inspector=new ProductImageInspector();
        assertThatThrownBy(()->inspector.inspect(fixture("png",1,1),"image/jpeg","front.jpg")).isInstanceOf(InvalidImageException.class);
        for(byte[] bytes:new byte[][]{"<html>".getBytes(StandardCharsets.US_ASCII),"MZsynthetic".getBytes(StandardCharsets.US_ASCII),"GIF89a".getBytes(StandardCharsets.US_ASCII),Arrays.copyOf(fixture("png",1,1),12)})
            assertThatThrownBy(()->inspector.inspect(bytes,"image/png","front.png")).isInstanceOf(InvalidImageException.class);
        // complete framing with damaged pixel data: the second SOI in the JPEG scan, a reserved DEFLATE block in the PNG
        byte[] jpeg=fixture("jpg",8,6);
        assertThat(inspector.inspect(jpeg,"image/jpeg","front.jpg").width()).isEqualTo(8);
        int scan=0; while((jpeg[scan]&255)!=0xff||(jpeg[scan+1]&255)!=0xda) scan++;
        int pixels=scan+2+((jpeg[scan+2]&255)<<8|jpeg[scan+3]&255);
        jpeg[pixels]=(byte)0xff; jpeg[pixels+1]=(byte)0xd8;
        assertThatThrownBy(()->inspector.inspect(jpeg,"image/jpeg","front.jpg")).as("damaged JPEG scan").isInstanceOf(InvalidImageException.class);
        var damaged=new ByteArrayOutputStream(); damaged.write(fixture("png",8,6),0,33);
        damaged.write(chunk("IDAT",new byte[]{0x78,(byte)0x9c,0x07,0,0,0,0})); damaged.write(chunk("IEND",new byte[0]));
        assertThatThrownBy(()->inspector.inspect(damaged.toByteArray(),"image/png","front.png")).as("damaged PNG pixels").isInstanceOf(InvalidImageException.class);
    }
    private static byte[] chunk(String type,byte[] data) {
        var buffer=java.nio.ByteBuffer.allocate(12+data.length).putInt(data.length).put(type.getBytes(StandardCharsets.US_ASCII)).put(data);
        var crc=new java.util.zip.CRC32(); crc.update(buffer.array(),4,4+data.length);
        return buffer.putInt((int)crc.getValue()).array();
    }
    @Test void dimensionsAreCheckedBeforePixelAllocation() throws Exception {
        byte[] bytes=fixture("png",1,1);
        var buffer=java.nio.ByteBuffer.wrap(bytes); buffer.putInt(16,100000); buffer.putInt(20,100000);
        var crc=new java.util.zip.CRC32(); crc.update(bytes,12,17); buffer.putInt(29,(int)crc.getValue());
        org.junit.jupiter.api.Assertions.assertTimeout(Duration.ofSeconds(2), () ->
            assertThatThrownBy(()->new ProductImageInspector().inspect(bytes,"image/png","front.png")).isInstanceOf(InvalidImageException.class));
        assertThat(new ProductImageInspector().inspect(fixture("png",4096,1),"image/png","front.png").width()).isEqualTo(4096);
        assertThatThrownBy(()->new ProductImageInspector().inspect(fixture("png",4097,1),"image/png","front.png")).isInstanceOf(InvalidImageException.class);
        assertThat(new ProductImageInspector().inspect(fixture("png",1,4096),"image/png","front.png").height()).isEqualTo(4096);
        assertThatThrownBy(()->new ProductImageInspector().inspect(fixture("png",1,4097),"image/png","front.png")).isInstanceOf(InvalidImageException.class);
    }
    @Test void reencodedBytesMustAlsoFitTheConfiguredLimit() throws Exception {
        var image=new BufferedImage(512,512,BufferedImage.TYPE_INT_RGB);
        var random=new java.util.Random(15); int[] row=new int[512];
        for(int x=0;x<row.length;x++) row[x]=0xff000000|random.nextInt(0x1000000);
        for(int y=0;y<512;y++) image.setRGB(0,y,512,1,row,0,512);
        var bytes=new ByteArrayOutputStream();
        var writer=ImageIO.getImageWritersByMIMEType("image/jpeg").next();
        try(var output=new javax.imageio.stream.MemoryCacheImageOutputStream(bytes)) {
            writer.setOutput(output); var parameters=writer.getDefaultWriteParam();
            parameters.setCompressionMode(javax.imageio.ImageWriteParam.MODE_EXPLICIT); parameters.setCompressionQuality(0.10f);
            writer.write(null,new javax.imageio.IIOImage(image,null,null),parameters); output.flush();
        } finally { writer.dispose(); image.flush(); }
        byte[] original=bytes.toByteArray();
        var encoded=new ProductImageInspector().inspect(original,"image/jpeg","front.jpg");
        assertThat(encoded.bytes().length).as("default sanitized encoding exceeds the low-quality JPEG fixture").isGreaterThan(original.length);
        assertThatThrownBy(() -> new ProductImageInspector(original.length).inspect(original,"image/jpeg","front.jpg")).isInstanceOf(InvalidImageException.class);
    }
}
