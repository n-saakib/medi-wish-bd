package bd.mediwish.storage;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.FileSystem;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.attribute.BasicFileAttributes;
import java.nio.file.spi.FileSystemProvider;
import java.util.UUID;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
class LocalObjectStorageTest {
 @TempDir Path root;
 @Test void createOnlyWritesPreserveOriginalAndOpenReadersSurviveDeletion() throws Exception {
  var storage=new LocalObjectStorage(root,"test-unit");
  String key="products/"+UUID.randomUUID()+"/"+UUID.randomUUID()+".png";
  byte[] original={1,2,3};
  assertThat(storage.put(key,original)).isEqualTo(ObjectStorage.PutResult.CREATED);
  assertThat(storage.put(key,original)).isEqualTo(ObjectStorage.PutResult.ALREADY_PRESENT);
  assertThatThrownBy(()->storage.put(key,new byte[]{4})).isInstanceOf(ObjectConflictException.class);
  var object=storage.get(key).orElseThrow();
  try(var stream=object.content()) {
   assertThat(stream.read()).isEqualTo(1);
   storage.delete(key);
   assertThat(storage.get(key)).isEmpty();
   assertThat(stream.readAllBytes()).containsExactly(2,3);
  }
  storage.delete(key);
 }
 @Test void noncanonicalKeysCannotEscapeTheNamespace() {
  var storage=new LocalObjectStorage(root,"test-unit");
  for(String key:new String[]{"../x","/abs","products\\a","products/a/../../b.png","products/ABCDEFAB-ABCD-ABCD-ABCD-ABCDEFABCDEF/abcdefab-abcd-abcd-abcd-abcdefabcdef.png"}) {
   assertThatThrownBy(()->storage.put(key,new byte[]{1})).isInstanceOf(IllegalArgumentException.class);
   assertThatThrownBy(()->storage.get(key)).isInstanceOf(IllegalArgumentException.class);
   assertThatThrownBy(()->storage.delete(key)).isInstanceOf(IllegalArgumentException.class);
  }
 }
 @Test void temporaryFilesAreRemovedAndRegularFileRootsFailBoundedly() throws Exception {
  var storage=new LocalObjectStorage(root,"test-unit");
  String key="products/"+UUID.randomUUID()+"/"+UUID.randomUUID()+".png";
  storage.put(key,new byte[]{1}); storage.put(key,new byte[]{1});
  assertThatThrownBy(()->storage.put(key,new byte[]{2})).isInstanceOf(ObjectConflictException.class);
  try(var files=java.nio.file.Files.walk(root)) { assertThat(files.filter(path->path.toString().endsWith(".tmp")).toList()).isEmpty(); }
  Path invalid=root.resolve("regular-file"); java.nio.file.Files.write(invalid,new byte[]{1});
  assertThatThrownBy(()->new LocalObjectStorage(invalid,"test-unit").put(key,new byte[]{1})).isInstanceOf(StorageUnavailableException.class);
 }
 // Doubles stand in for the file system: creating a real symbolic link needs a privilege the runner may lack.
 @Test void aLinkInThePathIsRefusedBeforeAnyFileIsTouched() throws Exception {
  Path linkRoot=mock(Path.class), base=mock(Path.class), target=mock(Path.class), parent=mock(Path.class);
  FileSystem fileSystem=mock(FileSystem.class);
  FileSystemProvider provider=mock(FileSystemProvider.class);
  BasicFileAttributes plain=mock(BasicFileAttributes.class), linked=mock(BasicFileAttributes.class);
  for(Path path:new Path[]{linkRoot,base,target,parent}) when(path.getFileSystem()).thenReturn(fileSystem);
  when(fileSystem.provider()).thenReturn(provider);
  when(linkRoot.resolve("test-unit")).thenReturn(base);
  when(base.toAbsolutePath()).thenReturn(base);
  when(base.normalize()).thenReturn(base);
  when(base.resolve(anyString())).thenReturn(target);
  when(target.normalize()).thenReturn(target);
  when(target.startsWith(base)).thenReturn(true);
  when(target.getParent()).thenReturn(parent);
  when(parent.getParent()).thenReturn(base);
  when(linked.isSymbolicLink()).thenReturn(true);
  when(provider.readAttributes(any(Path.class),eq(BasicFileAttributes.class),any(LinkOption[].class))).thenReturn(plain);
  // Only an ancestor is a link, not the file itself.
  when(provider.readAttributes(same(base),eq(BasicFileAttributes.class),any(LinkOption[].class))).thenReturn(linked);
  var storage=new LocalObjectStorage(linkRoot,"test-unit");
  String key="products/"+UUID.randomUUID()+"/"+UUID.randomUUID()+".png";
  assertThatThrownBy(()->storage.put(key,new byte[]{1})).isInstanceOf(StorageUnavailableException.class);
  assertThatThrownBy(()->storage.get(key)).isInstanceOf(StorageUnavailableException.class);
  assertThatThrownBy(()->storage.delete(key)).isInstanceOf(StorageUnavailableException.class);
  // Attribute reads are the only file-system calls: nothing was opened, created, moved or deleted.
  verify(provider,atLeastOnce()).readAttributes(any(Path.class),eq(BasicFileAttributes.class),any(LinkOption[].class));
  verifyNoMoreInteractions(provider);
 }
}
