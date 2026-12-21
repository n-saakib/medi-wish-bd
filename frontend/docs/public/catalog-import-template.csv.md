# `public/catalog-import-template.csv`

Source: [`public/catalog-import-template.csv`](../../public/catalog-import-template.csv)

The Ticket 21 import template (decision D12), served statically at `/catalog-import-template.csv` and linked with `download` from the Import page. One header line of the 15 template columns in template order (`id,version,kind,name,brandName,genericName,dosageForm,manufacturer,category,saleUnit,description,requireValidation,active,sellingPrice,mrp`) ending with CRLF; no data rows. It must stay equal to `templateColumns` in [`src/lib/catalogImport.ts`](../src/lib/catalogImport.ts.md) and to the server's column list.

The repository `.gitattributes` forces CRLF on checkout (`eol=crlf`), so Linux runners serve and test the same bytes as Windows.
