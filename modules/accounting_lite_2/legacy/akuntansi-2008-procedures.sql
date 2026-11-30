-- Stored procedure database akuntansi lama (SQL Server 2008), disalin apa adanya dari akuntansi.mdf.
-- Dipakai penulis cadangan format SQL Server 2008. Tidak memuat data atau kredensial.
-- Beberapa prosedur merujuk kolom yang sudah tidak ada; prosedur dibuat sebelum tabel (deferred name resolution).
CREATE PROCEDURE [dbo].[sp_deleteBarang]
(
  @kode nvarchar(50)
)
AS
DELETE FROM Barang WHERE kode = @kode


GO
CREATE PROCEDURE dbo.sp_deleteDetailTransaksiBarang
	
	(
	@noBukti nvarchar(50)
	)
	
AS
	/* SET NOCOUNT ON */ 
	DELETE FROM DetailTransaksiBarang WHERE noBukti=@noBukti
	
	RETURN

GO
CREATE PROCEDURE dbo.sp_deleteRekening 
	(
	 @noRek nvarchar(50)
	)
	
AS
	/* SET NOCOUNT ON */
	DELETE FROM Rekening WHERE noRek=@noRek 
	RETURN

GO

CREATE PROCEDURE [dbo].[sp_deleteSupplier]
(
	@kode nvarchar(50)
)
AS
DELETE FROM Supplier WHERE kode = @kode


GO
CREATE PROCEDURE dbo.sp_deleteUser 
	(
	@userID nvarchar(50)
	)
AS
	/* SET NOCOUNT ON */ 
	DELETE FROM Pengguna WHERE userID=@userID
	RETURN

GO
CREATE PROCEDURE [dbo].[sp_getBarangList] 
	/*
	(
	@parameter1 int = 5,
	@parameter2 datatype OUTPUT
	)
	*/
AS
	/* SET NOCOUNT ON */ 
	SELECT kode,nama FROM Barang
	
	RETURN

GO
CREATE PROCEDURE dbo.sp_getNamaRekeningFromKode
	
	(
	@kode nvarchar(50)
	)
	
AS
	/* SET NOCOUNT ON */
	SELECT     nama
	FROM         Rekening
	WHERE     (noRek = @kode) 
	RETURN

GO
CREATE PROCEDURE dbo.sp_getRekeningList 
	/*
	(
	@parameter1 int = 5,
	@parameter2 datatype OUTPUT
	)
	*/
AS
	/* SET NOCOUNT ON */ 
	SELECT * FROM Rekening
	RETURN

GO
CREATE PROCEDURE dbo.sp_getRekeningSupplier 
	
	(
	@supplierID  nvarchar(50)
	)
	
AS
	/* SET NOCOUNT ON */ 
	SELECT     noRekDebitImport, noRekKreditImport, noRekDebitEksport, noRekKreditEksport
	FROM         Supplier
	WHERE     (kode = @supplierID) 
	RETURN

GO
CREATE PROCEDURE dbo.sp_getSupplierList 
	/*
	(
	@parameter1 int = 5,
	@parameter2 datatype OUTPUT
	)
	*/
AS
	/* SET NOCOUNT ON */ 
	SELECT      Supplier.*
	FROM          Supplier 
	RETURN

GO
CREATE PROCEDURE dbo.sp_getUserList
	
AS
	SELECT userID,nama,password,alamat,telepon,hak FROM Pengguna
	RETURN

GO
CREATE PROCEDURE [dbo].[sp_insertBarang]
(
	@kode nvarchar(50),
	@nama nvarchar(max),
	@jumlah bigint,
	@kursTipeBeli nvarchar(max),
	@kursTipeJual nvarchar(max),
	@kursBeli money,
	@kursJual money,
	@hargaBeli money,
	@hargaJual money,
	@tanggal datetime
)

as

INSERT INTO Barang(kode, nama, jumlah, kursTipeBeli, kursTipeJual, kursBeli, kursJual, hargaBeli, hargaJual,tanggal)
VALUES (@kode,@nama, @jumlah, @kursTipeBeli, @kursTipeJual, @kursBeli, @kursJual, @hargaBeli, @hargaJual, @tanggal)


/****** Object:  StoredProcedure [dbo].[sp_insertDetailTransaksiBarangKeluar]    Script Date: 08/17/2006 15:54:05 ******/
SET ANSI_NULLS ON

GO



-- =============================================
-- Author:		Fimana Sukma
-- Create date: Kamis, 22 Juni 2006
-- Description:	
-- =============================================
CREATE PROCEDURE [dbo].[sp_insertDetailTransaksi] 
	-- Add the parameters for the stored procedure here
	@noBukti nvarchar(50),
	@noRek nvarChar(50),
	@keterangan nvarChar(max),
	@Debet money,
	@Kredit money, 
	@Waktu datetime
AS
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	
    -- Insert statements for procedure here
	INSERT INTO DetailTransaksi 
	(noBukti, keterangan, noRek, Debet, Kredit, Waktu)
	VALUES
	(@noBukti, @keterangan, @noRek, @Debet, @Kredit, @Waktu)
	RETURN
END




GO
CREATE PROCEDURE dbo.sp_insertRekening 
	
	(
	@noRek nvarchar(50),
	@nama nvarchar(max),
	@tingkat nvarchar(50),
	@induk nvarchar(50),
	@keterangan nvarchar(max),
	@userID nvarchar(50),
	@tanggal datetime,
	@tipe bit,
	@status nvarchar(50),
	@kelompok bit,
	@lawanRek nvarchar(50)
	)
	
AS
	/* SET NOCOUNT ON */ 
	INSERT INTO Rekening(noRek,nama,tingkat,induk,status,keterangan,userID,tanggal,tipe,kelompok,lawanRek) VALUES 
	(@noRek,@nama,@tingkat,@induk,@status,@keterangan,@userID,@tanggal,@tipe,@kelompok,@lawanRek)
	RETURN

GO

-- =============================================
-- Author:		Fimana
-- Create date: Kamis, 22 Juni 2006
-- Description:	
-- =============================================
CREATE PROCEDURE [dbo].[sp_insertTransaksi] 
	-- Add the parameters for the stored procedure here
	@noBukti nvarchar(50), 
	@Uraian nvarchar(max),
	@Jumlah money,
	@Tanggal datetime,
	@UserID nvarchar(50),
    @Jenis nvarchar(50)
AS
BEGIN
	INSERT INTO Transaksi (noBukti, Uraian, Jumlah, Tanggal, UserID, Jenis) 
    VALUES
    (@NoBukti, @Uraian, @Jumlah, @Tanggal, @UserID, @Jenis)
	RETURN
END


GO
CREATE PROCEDURE dbo.sp_insertTransaksiBarang
	(
	@noBukti nvarchar(50),
	@BC23 nvarchar(max),
	@noContainer nvarchar(max),
           @Tanggal datetime,
           @KodeSupplier nvarchar(50),
           @kursTipe nvarchar(50),
           @kursValue money,
           @beaMasuk money,
           @totalAmount int,
           @totalPembelian money,
           @tipeTransaksi int
	)
	
AS
	/* SET NOCOUNT ON */ 
	INSERT INTO [akuntansi].[dbo].[TransaksiBarang]
           ([noBukti]
           ,[BC23]
           ,[noContainer]
           ,[Tanggal]
           ,[KodeSupplier]
           ,[kursTipe]
           ,[kursValue]
           ,[beaMasuk]
           ,[totalAmount]
           ,[totalPembelian]
           ,[tipeTransaksi])
     VALUES
           (@noBukti,@BC23,@noContainer,@Tanggal,@KodeSupplier,@kursTipe,@kursValue,@beaMasuk,@totalAmount,@totaLPembelian,@tipeTransaksi)
           
	RETURN

GO
CREATE PROCEDURE dbo.sp_insertUser
	(
	@userID nvarchar(50),
	@nama nvarchar(max),
	@password nvarchar(50),
	@alamat nvarchar(max),
	@telepon nvarchar(50),
	@hak int
	)
AS
	/* SET NOCOUNT ON */ 
	INSERT INTO Pengguna(userID,nama,password,alamat,telepon,hak) VALUES (@userID,@nama,@password,@alamat,@telepon,@hak)
RETURN

GO


CREATE PROCEDURE [dbo].[sp_updateBarang]
(
	@newKode nvarchar(50),
	@nama nvarchar(max),
	@jumlah bigint,
	@kursTipeBeli nvarchar(max),
	@kursTipeJual nvarchar(max),
	@kursBeli money,
	@kursJual money,
	@hargaBeli money,
	@hargaJual money,
	@tanggal datetime,
	@oldKode nvarchar(50)
)
AS
UPDATE Barang SET kode = @newKode, nama = @nama, jumlah = @jumlah, kursTipeBeli = @kursTipeBeli, kursTipeJual = @kursTipeJual, kursBeli = @kursBeli, kursJual = @kursJual, hargaBeli = @hargaBeli, hargaJual = @hargaJual, tanggal = @tanggal WHERE kode = @oldKode

/****** Object:  StoredProcedure [dbo].[sp_updateDetailTransaksiBarangKeluar]    Script Date: 08/17/2006 15:55:04 ******/
SET ANSI_NULLS ON

GO
CREATE PROCEDURE dbo.sp_updateRekening 
	(
	@noRek nvarchar(50),
	@nama nvarchar(max),
	@tingkat nvarchar(50),
	@induk nvarchar(50),
	@keterangan nvarchar(max),
	@userID nvarchar(50),
	@tanggal datetime,
	@tipe bit,
	@status nvarchar(50),
	@kelompok bit,
	@lawanRek nvarchar(50)
	)
	
AS
	UPDATE Rekening SET nama=@nama, tingkat=@tingkat, induk=@induk, keterangan=@keterangan, userID=@userID,
	tanggal=@tanggal,tipe=@tipe,status=@status,kelompok=@kelompok,lawanRek=@lawanRek WHERE noRek=@noRek
	RETURN

GO

CREATE PROCEDURE [dbo].[sp_updateSupplier]
(
	@newKode nvarchar(50), @nama nvarchar(max), @alamat nvarchar(max), @oldKode nvarchar(50)
)
AS
UPDATE Supplier SET kode = @newKode, nama = @nama, alamat = @alamat WHERE kode = @oldKode

/****** Object:  StoredProcedure [dbo].[sp_updateTransaksiBarangKeluar]    Script Date: 08/17/2006 15:56:25 ******/
SET ANSI_NULLS ON

GO
CREATE PROCEDURE dbo.sp_updateUser 
	(
	@userID nvarchar(50),
	@nama nvarchar(max),
	@password nvarchar(50),
	@alamat nvarchar(max),
	@telepon nvarchar(50),
	@hak int
	)	
AS
	/* SET NOCOUNT ON */
	UPDATE Pengguna SET nama=@nama, password=@password, alamat=@alamat, telepon=@telepon, hak=@hak WHERE userID=@userID 
	RETURN

GO
